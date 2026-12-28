// Belge ↔ CRDT çift yönlü bağlama (collab-binding, Dalga 4B) — saf mantık, DOM yok.
//
// Bir CadDocument'ı (src/document.js) ortak çalışma modelinin CRDT belgesine (src/collab/model.js, crdt-adapter.js) bağlar:
//   yerel → CRDT : her yerel commit / geri al / yinele adımı TEK CRDT işlemiyle yazılır (yalnız değişen nesne kayıtları
//                  ve değişen alanlar; katman, blok, kısıt, grup … "geri kalan" koleksiyonlar fark yazımıyla). Commit
//                  dışı değişiklikler (çizim sırası REORDER, katman aç/kapa gibi doğrudan değişiklikler) belgenin
//                  'change' olayında sıra + geri kalan farkıyla yazılır.
//   CRDT → yerel : başka eşten gelen işlem bittiğinde değişen kayıtlar okunur ve belgeye
//                  doc.commit(etiket, değişiklikler, null, {remote:true}) ile uygulanır: geri al yığınına GİRMEZ,
//                  kancalar kind 'remote' görür, işlem günlüğü kind:'remote' yazar.
//
// Yansıma döngüsü yok: bağlamanın kendi yazımları kendine özgü bir köken (origin) belirteciyle yapılır ve gözlemci bu kökeni
// atlar; uzak uygulama sırasında belgenin kancaları ve olayları (kind 'remote', 'change', 'load') yok sayılır. Böylece uzak
// değişiklik CRDT'ye geri yazılmaz (sınama: uzak uygulama sırasında üretilen güncelleme sayısı 0).
// Uzak uygulama sırasında bir kancanın tepki olarak yaptığı GERÇEK yerel adım (kind commit/undo/redo) düşürülmez:
// kuyruğa alınır ve uygulama bitince yazılır (yansıma sayılmaz; eşler yine yakınsar).
//
// UID: kayıt anahtarı nesnenin UID'sidir (src/uid.js). TRIM / PEDIT gibi "yer değiştirme" işlemlerinde aynı adımda silinen
// nesnenin UID'sini devralan yeni nesne CRDT'de AYNI kaydın değişikliğidir (tür ve geometri değişir); karşı eşte de aynı
// UID'li nesne yerinde değişir. Nesne alan grupları (g/s/x/f:) ve kesirli sıra anahtarı (k) model.js ile birebir aynı
// biçimde üretilir: tam dönüştürme (vcadToCrdt) ile artımlı yazım aynı kaydı verir.
//
// Eşzamanlı düzenleme: kazanan CRDT'nin belirlenimci kuralıyla seçilir (alan grubu başına son yazan; istemci kimliği eşitliği
// bozar), silme düzenlemeyi yener. Bütün eşler aynı sonuca varır.
//
// Sıra: her alanın (model / pafta) çizim sırası (k, uid) sıralamasıdır. Yerel eklemede yeni nesne komşularının arasına anahtar
// alır; uzak eklemede ikili aramayla yerine konur.
//
// Sınırlar (belgelendi, docs/features/collab-binding.md): blok tanımları her yerel adımda yeniden özetlenir (çok büyük blok
// tablolarında maliyet ölçülmeli); commit dışında nesneyi yerinde değiştiren eklenti kodu fark edilmez (resync() gerekir);
// tutamaç (DXF handle) çakışması uzak eklemede düzeltilmez (DXF yazımı kendi denetimini yapar).
import { loadVpItems } from '../layout/vpitems.js'; // r6-pafta
import { crdt as defaultAdapter } from './crdt-adapter.js';
import { vcadToCrdt, crdtToVcad, vcadToSnapshot, snapshotToVcad, entityGroups, entityFromGroups, jsonClone, MODEL_SPACE, COLLECTIONS, MODEL_SCHEMA } from './model.js';
import { fieldSets, validEntityFieldKey } from './fields.js';
import { blobify, unblobify, BLOB_MIN } from './blobs.js';
import { keyBetween, nKeysBetween, compareOrder, validOrderKey, stableOrderKeys } from './fracindex.js';
import { registerCommitHook, collabFields, registry as EXT } from '../ext-api.js';
import { serializeGroups, restoreGroups } from '../groups.js';
import { newItemId } from '../document.js';
import { validUid, uniqueUids, ensureDocUids } from '../uid.js';
import { VCAD_FORMAT, VCAD_VERSION } from '../vcad-migrate.js';
import { canonicalJson } from '../plugin-host.js';
import { t } from '../i18n.js';

/** Nesne dışı ("geri kalan") koleksiyonlar */
export const REST_COLLECTIONS = Object.freeze(COLLECTIONS.filter((c) => c !== 'entities'));
const STUB = '$collabStub';
const LOCAL_KINDS = new Set(['commit', 'undo', 'redo']);
// uzak uygulamada önce yapı (katman, çizgi tipi, stil, blok, pafta), sonra nesneler, en son başvurulu veri
const PHASE1 = ['meta', 'layers', 'ltypes', 'styles', 'blocks', 'layouts'];
const PHASE3 = ['constraints', 'groups', 'ext'];
const canon = (v) => canonicalJson(jsonClone(v) ?? null);

/** Adımdaki (birleşik adımlar düzleştirilmiş) değişiklikler */
function flatChanges(op, out = []) {
  if (!op) return out;
  for (const c of op.changes || []) if (c) out.push(c);
  for (const s of op.ops || []) flatChanges(s, out);
  return out;
}

/**
 * Belgeyi CRDT'ye bağlar.
 * @param {import('../document.js').CadDocument} doc  model alanı belgesi (paftalar doc.layouts üzerinden izlenir)
 * @param {*} crdtDoc  createCrdtDoc() belgesi
 * @param {object} [opts]
 *   mode      'publish' (yerel belge CRDT'ye yazılır; oturumu açan eş) | 'join' (CRDT belgeye yüklenir; katılan eş) | 'none'
 *   A         CRDT adaptörü (varsayılan crdt-adapter.js)
 *   fields    registerCollabField tanımları (dizi ya da dizi döndüren işlev; varsayılan ext-api collabFields())
 *   project   () → {alan: değer} proje düzeyi veri (ör. {panels}); yalnız 'project' kapsamında kayıtlı alanlar yazılır
 *   onProject (anahtar, değer) → uzak eşten gelen proje düzeyi alan
 *   peer      bu bağlamanın köken (origin) etiketi (yalnız tanılama; CRDT'ye yazılmaz)
 *   remotePeer uzak adımların eş etiketi (op.peer). Kimlik belirtmeyen oturum takma adı olmalı, görünen ad VERİLMEMELİ
 *             (KVKK; plan §6 K-C9). İşlem günlüğü etiketi yine de olduğu gibi yazmaz, bellekteki takma ada çevirir.
 *             Varsayılan yok.
 *   remoteLabel uzak commit etiketi (varsayılan t('Eş değişikliği'))
 *   onLocalLoad (binding) oturum sürerken belgeye yerel olarak yeni dosya yüklenirse çağrılır (varsayılan: bağlama kopar,
 *             stats.detached = true; ortak belgenin üstüne yazılmaz)
 *   blobMin   blob eşiği (bayt, varsayılan model.js ile aynı)
 * @returns binding {origin, stats, joinReport, resync(), reload(), destroy(), isApplying()}
 */
export function bindDocument(doc, crdtDoc, opts = {}) {
  const A = opts.A || defaultAdapter;
  const blobMin = opts.blobMin ?? BLOB_MIN;
  const origin = Object.freeze({ collabBinding: true, peer: opts.peer ?? null });
  const fieldsNow = () => (typeof opts.fields === 'function' ? opts.fields() : opts.fields ?? collabFields());
  const stats = { localTx: 0, remoteTx: 0, remoteChanges: 0, echoWrites: 0, missingBlobs: 0, reindex: 0, incomplete: 0 };
  let applying = 0, destroyed = false;
  // Uzak uygulama (ya da yinelenen UID temizliği) sırasında bir kancanın / API dinleyicisinin tepki olarak yaptığı GERÇEK
  // yerel adımlar: o an CRDT'ye yazılmaz (uygulama yarıda), uygulama bitince sırayla yazılır (flushQueued). Düşürülseydi
  // adım yerel belgede ve geri al yığınında kalır, eşlere hiç gitmezdi (eşler resync() çağrılana dek ayrışırdı).
  const queued = []; // [belge, alan, adım]
  const skipChange = new Set(); // commit'in hemen ardından gelen 'change' olayı (commit kancasında zaten yazıldı)

  const roots = {};
  const R = (name) => (roots[name] ||= A.root(crdtDoc, name));
  const coll = () => R('entities');
  const blobsColl = () => R('blobs');
  const putBlob = (key, bytes) => { if (!A.has(blobsColl(), key)) A.putBinary(blobsColl(), key, bytes); };
  const getBlob = (key) => A.getBinary(blobsColl(), key);
  // Sıra anahtarı. Sırasız teslimde bir kaydın 'k' alanı geçici olarak eksik olabilir (yeni değer önceki güncellemeyi
  // bekler): o sürede son bilinen anahtar kullanılır, yeni anahtar gelince nesne yeniden yerleştirilir.
  const kCache = new Map();
  const kOf = (uid) => {
    const r = A.record(coll(), uid);
    const k = r && A.getField(r, 'k');
    if (validOrderKey(k)) { kCache.set(uid, k); return k; }
    return kCache.get(uid) ?? null;
  };

  // ---------------------------------------------------------------- alanlar (model / pafta)
  const layoutByName = (sp) => (doc.layouts || []).find((L) => String(L.name) === sp);
  /** Belge → alan adı ('' model, pafta adı) ya da null (bu çizime ait değil) */
  const spaceOfDoc = (d) => {
    if (d === doc) return MODEL_SPACE;
    const L = (doc.layouts || []).find((x) => x._doc === d);
    return L ? String(L.name) : null;
  };

  // ---------------------------------------------------------------- UID dizini (uid → {sp, id} | {sp, raw:true})
  let layNames = null; // r6-pafta: son yazılan pafta adları
  let index = new Map();
  function rebuildIndex() {
    layNames ??= new Set((doc.layouts || []).map((L) => String(L.name)));
    stats.reindex++;
    index = new Map();
    for (const id of doc.order) { const u = doc.items.get(id)?.e?.uid; if (u) index.set(u, { sp: MODEL_SPACE, id }); }
    for (const L of doc.layouts || []) {
      const sp = String(L.name);
      if (L._doc) for (const id of L._doc.order) { const u = L._doc.items.get(id)?.e?.uid; if (u) index.set(u, { sp, id }); }
      else for (const e of L.entities || []) if (e?.uid) index.set(e.uid, { sp, raw: true });
    }
  }
  const docOfSpace = (sp) => (sp === MODEL_SPACE ? doc : layoutByName(sp)?._doc || null);
  function validLoc(uid, v) {
    if (!v) return false;
    if (v.raw) { const L = layoutByName(v.sp); return !!L && !L._doc && (L.entities || []).some((e) => e?.uid === uid); }
    const d = docOfSpace(v.sp);
    return !!d && d.items.get(v.id)?.e?.uid === uid;
  }
  /** uid'nin yerel konumu. Yeni eklenen ('add') kayıt dizinde yoksa yeni sayılır; aksi hâlde dizin yeniden kurulur. */
  function locate(uid, trustMiss = false) {
    const v = index.get(uid);
    if (validLoc(uid, v)) return v;
    if (!v && trustMiss) return null;
    rebuildIndex();
    const w = index.get(uid);
    return validLoc(uid, w) ? w : null;
  }

  // ---------------------------------------------------------------- yerel → CRDT: nesne kaydı
  function writeEntity(e, sp, k, F) {
    const C = coll(), uid = e.uid;
    const old = A.record(C, uid);
    let foreign = null;
    if (old) for (const f of A.fieldNames(old)) if (f.startsWith('f:') && validEntityFieldKey(f.slice(2))) (foreign ||= new Set()).add(f.slice(2));
    const rec = entityGroups(jsonClone(e), F.entity, foreign);
    rec.g = blobify(rec.g, putBlob, { min: blobMin });
    if (rec.x) rec.x = blobify(rec.x, putBlob, { min: blobMin });
    const full = { k: k ?? (old ? A.getField(old, 'k') : null) ?? keyBetween(null, null), sp, ...rec };
    // Tür değişti (TRIM daire → yay, PEDIT çizgi → polyline): kayıt BÜTÜN olarak yenilenir. Tür ('t') ve geometri ('g')
    // ayrı alanlardır; alan alan yazılsaydı eşzamanlı bir taşıma eski türün geometrisini yeni türün üstüne yazabilirdi
    // (ör. t=LWPOLYLINE, g=çizgi uçları). Kaydın yenilenmesi eski kayda yapılan eşzamanlı düzenlemeyi belirlenimci olarak düşürür.
    if (!old || A.getField(old, 't') !== full.t) { A.putRecord(C, uid, full, { owned: true }); return; }
    const keep = (f) => f.startsWith('f:') && !F.entity.has(f.slice(2)) && validEntityFieldKey(f.slice(2));
    A.patchRecord(C, uid, full, { owned: true, keep });
  }

  /** Alanın sıra listesi (uid) — model / açık pafta belgesi */
  const orderUids = (d) => d.order.map((id) => d.items.get(id)?.e?.uid);

  /**
   * Yeni (CRDT'de bu alanda kaydı olmayan) uid'lere sıra anahtarı: komşu anahtarların arasına. Komşu anahtarı yoksa ya da
   * sırasızsa (eşit anahtar) alanın bütün anahtarları stableOrderKeys ile onarılır (yalnız değişenler yazılır).
   * @returns Map(uid → k)
   */
  function assignKeys(d, fresh) {
    const out = new Map();
    if (!fresh.size) return out;
    const uidAt = (i) => d.items.get(d.order[i])?.e?.uid;
    const n = d.order.length;
    // konumlar: az sayıda yeni nesnede indexOf (yerel, hızlı), çokta tam liste
    let pos;
    if (fresh.size <= 64) {
      pos = [];
      for (const [u, id] of fresh) { const i = d.order.indexOf(id); if (i >= 0) pos.push(i); else return out; }
      pos.sort((a, b) => a - b);
    } else {
      pos = [];
      for (let i = 0; i < n; i++) if (fresh.has(uidAt(i))) pos.push(i);
    }
    let ok = true;
    for (let p = 0; p < pos.length && ok;) {
      const s = pos[p];
      let e = s + 1; p++;
      while (p < pos.length && pos[p] === e) { e++; p++; }
      const pk = s > 0 ? kOf(uidAt(s - 1)) : null, nk = e < n ? kOf(uidAt(e)) : null;
      if ((s > 0 && !pk) || (e < n && !nk) || (pk && nk && !(pk < nk))) { ok = false; break; }
      const ks = nKeysBetween(pk, nk, e - s);
      for (let j = s; j < e; j++) out.set(uidAt(j), ks[j - s]);
    }
    if (ok) return out;
    out.clear();
    const uids = orderUids(d);
    const ks = stableOrderKeys(uids, (u) => (fresh.has(u) ? undefined : kOf(u) ?? undefined));
    const C = coll();
    for (let i = 0; i < n; i++) {
      const u = uids[i];
      if (fresh.has(u)) { out.set(u, ks[i]); continue; }
      const r = A.record(C, u);
      if (r && A.getField(r, 'k') !== ks[i]) A.setField(r, 'k', ks[i]);
    }
    return out;
  }

  /** Bir yerel adımın nesne değişikliklerini yazar */
  function writeChanges(d, sp, op, F, dupes = []) {
    const touched = new Map(); // uid → Set(id)
    for (const c of flatChanges(op)) {
      if ((c.before || c.after)?.type === 'VIEWPORT') continue; // r6-pafta: pencereler pafta kaydıyla (layouts.v) taşınır
      for (const side of [c.before, c.after]) {
        const u = side?.uid;
        if (!validUid(u)) continue;
        if (!touched.has(u)) touched.set(u, new Set());
        touched.get(u).add(c.id);
      }
    }
    if (!touched.size) return;
    const C = coll();
    const live = [], fresh = new Map(), addedIds = new Set();
    // ekleme/silme çifti (geri alda yönü ters): yeniden eklenen nesnenin sıradaki yeri aşağıda denetlenir
    for (const c of flatChanges(op)) if ((c.after == null) !== (c.before == null)) addedIds.add(c.id);
    for (const [u, ids] of touched) {
      let id = null;
      for (const x of ids) if (d.items.get(x)?.e?.uid === u) { id = x; break; }
      const r = A.record(C, u);
      if (id == null) {
        // başka alana taşınmış nesnenin kaydını bu alanın silmesi kaldırmaz
        if (r && (A.getField(r, 'sp') ?? MODEL_SPACE) === sp) A.remove(C, u);
        continue;
      }
      // Aynı UID yerelde başka bir öğede de duruyorsa (ör. uzak eşin yeniden eklediği nesne + yerel geri alın dirilttiği
      // eski öğe): bu adım kazanır, eski kopya aşağıda geri al yığınına girmeden kaldırılır (UID belgede tekil kalır).
      const prev = index.get(u);
      if (prev && !(prev.sp === sp && prev.id === id) && validLoc(u, prev)) dupes.push([u, prev]);
      index.set(u, { sp, id });
      live.push([u, id]);
      if (!r || (A.getField(r, 'sp') ?? MODEL_SPACE) !== sp) fresh.set(u, id);
    }
    const keys = assignKeys(d, fresh);
    for (const [u, id] of live) writeEntity(d.items.get(id).e, sp, keys.get(u), F);
    // UID devralan ekleme (TRIM, PEDIT …) nesneyi sırada başka yere koymuş olabilir: komşular denetlenir, gerekirse onarılır
    let needSync = false;
    for (const [u, id] of live) {
      if (!addedIds.has(id) || fresh.has(u)) continue;
      const i = d.order.indexOf(id), k = kOf(u);
      const pu = i > 0 ? d.items.get(d.order[i - 1])?.e?.uid : null, nu = i >= 0 && i < d.order.length - 1 ? d.items.get(d.order[i + 1])?.e?.uid : null;
      const pk = pu ? kOf(pu) : null, nk = nu ? kOf(nu) : null;
      if (i < 0 || !k || (pu && (!pk || compareOrder(pk, pu, k, u) >= 0)) || (nu && (!nk || compareOrder(k, u, nk, nu) >= 0))) { needSync = true; break; }
    }
    if (needSync) syncOrder(d, sp, F);
  }

  /** Yinelenen UID'li eski yerel kopyaları kaldırır (CRDT'ye yazılmaz: kayıt zaten kazanan kopyanın içeriğini taşır) */
  function dropDuplicates(dupes) {
    stats.duplicates = (stats.duplicates || 0) + dupes.length;
    applying++;
    try {
      const perDoc = new Map();
      for (const [u, loc] of dupes) {
        if (loc.raw) { const L = layoutByName(loc.sp); const i = L ? L.entities.findIndex((e) => e?.uid === u) : -1; if (i >= 0) L.entities.splice(i, 1); continue; }
        const d = docOfSpace(loc.sp), it = d?.items.get(loc.id);
        if (!it) continue;
        if (!perDoc.has(d)) perDoc.set(d, []);
        perDoc.get(d).push({ id: loc.id, before: structuredClone(it.e), after: null });
      }
      for (const [d, list] of perDoc) d.commit(opts.remoteLabel ?? t('Eş değişikliği'), list, null, { remote: true, peer: opts.remotePeer ?? null });
    } finally { endApply(); }
  }

  /** Uygulama evresinden çıkış: en dıştaki çıkışta bekleyen yerel adımlar yazılır */
  function endApply(flush = true) {
    applying--;
    if (flush && !applying) flushQueued();
  }

  /** Uygulama sırasında kuyruğa alınan yerel adımları CRDT'ye yazar (uygulama dışında: yansıma sayılmaz) */
  function flushQueued() {
    for (let guard = 0; queued.length && !destroyed && !applying && guard < 64; guard++) {
      const [d, sp, op] = queued.shift();
      writeLocal(d, sp, op);
    }
  }

  /** Bir yerel adımı (commit / geri al / yinele) tek CRDT işlemiyle yazar */
  function writeLocal(d, sp, op) {
    const F = fieldSets(fieldsNow());
    stats.localTx++;
    const dupes = [];
    A.transact(crdtDoc, () => { writeChanges(d, sp, op, F, dupes); syncLayoutNames(F); writeRest(F); }, origin);
    if (dupes.length) dropDuplicates(dupes);
  }

  // r6-pafta: pafta eklenince / yeniden adlandırılınca / silinince nesne kayıtlarının alanı (sp) izlenir
  const namesNow = () => new Set((doc.layouts || []).map((L) => String(L.name)));
  function syncLayoutNames(F) {
    const now = namesNow(), was = layNames;
    layNames = now;
    if (!was || (was.size === now.size && [...now].every((x) => was.has(x)))) return;
    for (const L of doc.layouts || []) if (!was.has(String(L.name))) syncOrder(doc.paperDoc(L), String(L.name), F);
    const gone = new Set([...was].filter((x) => !now.has(x))), C = coll();
    if (gone.size) for (const u of [...A.keys(C)]) { const r = A.record(C, u); if (r && gone.has(A.getField(r, 'sp'))) A.remove(C, u); }
  }

  /** Alanın çizim sırasını CRDT ile uyumlar (commit dışı sıra değişikliği; kaydı olmayan nesne de yazılır) */
  function syncOrder(d, sp, F) {
    const uids = orderUids(d), C = coll();
    const missing = new Set();
    let sorted = true, pk = null, pu = null;
    for (const u of uids) {
      if (!u) continue;
      const r = A.record(C, u);
      if (!r || (A.getField(r, 'sp') ?? MODEL_SPACE) !== sp) { missing.add(u); sorted = false; continue; }
      const k = A.getField(r, 'k');
      if (!validOrderKey(k) || (pk != null && compareOrder(pk, pu, k, u) >= 0)) sorted = false;
      pk = k; pu = u;
    }
    if (sorted) return;
    const ks = stableOrderKeys(uids, (u) => (missing.has(u) ? undefined : kOf(u) ?? undefined));
    for (let i = 0; i < uids.length; i++) {
      const u = uids[i];
      if (!u) continue;
      if (missing.has(u)) { const id = d.order[i]; index.set(u, { sp, id }); writeEntity(d.items.get(id).e, sp, ks[i], F); continue; }
      const r = A.record(C, u);
      if (r && A.getField(r, 'k') !== ks[i]) A.setField(r, 'k', ks[i]);
    }
  }

  // ---------------------------------------------------------------- yerel → CRDT: geri kalan (nesne dışı)
  /** Nesneler olmadan vcad: kısıt/grup başvuruları için yalnız uid taşıyan taslak nesneler (STUB) */
  function restVcad(F) {
    if (!validUid(doc.uid)) ensureDocUids(doc);
    uniqueUids(doc.layers.values());
    const blocks = [...doc.blocks.values()];
    uniqueUids(blocks);
    for (const bl of blocks) uniqueUids(bl?.entities); // blok içi nesne UID'leri (toNative/ensureDocUids ile aynı kural)
    const ids = [], seen = new Set();
    const addId = (id) => { if (id != null && !seen.has(id) && doc.items.has(id)) { seen.add(id); ids.push(id); } };
    for (const c of doc.constraints || []) { addId(c.a?.id); addId(c.b?.id); addId(c.m?.id); }
    const groups = serializeGroups(doc);
    for (const g of groups) for (const id of g.ids) addId(id);
    const docExt = {};
    for (const key of F.doc) {
      const hook = (EXT.nativeHooks || []).find((k) => k.key === key);
      if (!hook) continue;
      try { const v = hook.save(doc); if (v !== undefined) docExt[key] = v; } catch (err) { console.warn('Eklenti proje kancası hatası', err); }
    }
    const project = {};
    const pd = opts.project?.() || {};
    for (const key of F.project) if (pd[key] !== undefined) project[key] = pd[key];
    return {
      format: VCAD_FORMAT, version: VCAD_VERSION, uid: doc.uid, units: doc.units, ltscale: doc.ltscale, header: { INSUNITS: doc.units },
      layers: [...doc.layers.values()], ltypes: [...doc.ltypes.entries()].map(([key, def]) => ({ key, def })), textStyles: [...doc.textStyles.values()],
      psltscale: doc.psltscale, blocks: [...doc.blocks.values()],
      entities: ids.map((id) => ({ uid: doc.items.get(id).e.uid, type: STUB })), idMap: ids,
      constraints: doc.constraints || [], groups,
      layouts: (doc.layouts || []).map(({ _doc, entities, ...l }) => ({ ...l, entities: [] })),
      docExt, ...project,
    };
  }

  function restPrev() {
    const prev = {};
    for (const c of REST_COLLECTIONS) {
      const C = R(c), m = new Map();
      for (const key of A.keys(C)) { const r = A.record(C, key); const k = r && A.getField(r, 'k'); if (k != null) m.set(key, k); }
      prev[c] = m;
    }
    return prev;
  }

  // Geri kalan veri her yerel adımda yeniden üretilir; bölüm başına JSON imzası değişmeyen bölümler (çoğu adımda bloklar,
  // katmanlar …) kopyalanmaz, özetlenmez ve CRDT ile karşılaştırılmaz (100 bin nesnede adım başına maliyet buradaydı).
  let lastSig = null;
  const PART_COLLS = { meta: [], layers: ['layers'], ltypes: ['ltypes'], styles: ['styles'], blocks: ['blocks'], layouts: ['layouts'], refs: ['constraints', 'groups'], ext: ['ext'] };
  function writeRest(F) {
    const v = restVcad(F);
    const projectVals = [...F.project].sort().map((k) => [k, v[k]]);
    const parts = {
      meta: [v.uid, v.units, v.ltscale, v.psltscale, v.header], layers: v.layers, ltypes: v.ltypes, styles: v.textStyles, blocks: v.blocks,
      layouts: v.layouts, refs: [v.entities, v.constraints, v.groups], ext: [v.docExt, projectVals, [...F.doc].sort()],
    };
    const sig = {}, changed = new Set();
    for (const [k, val] of Object.entries(parts)) {
      let s;
      try { s = JSON.stringify(val); } catch { s = null; } // çevrimsel/BigInt: her seferinde yazılır
      sig[k] = s;
      if (s == null || !lastSig || lastSig[k] !== s) changed.add(k);
    }
    lastSig = sig;
    if (!changed.size) return;
    // değişmeyen bölümler boşaltılır (özetlenmez), yalnız değişen bölümlerin koleksiyonları yazılır
    if (!changed.has('layers')) v.layers = [];
    if (!changed.has('ltypes')) v.ltypes = [];
    if (!changed.has('styles')) v.textStyles = [];
    if (!changed.has('blocks')) v.blocks = [];
    if (!changed.has('layouts')) v.layouts = [];
    if (!changed.has('refs')) { v.entities = []; v.idMap = []; v.constraints = []; v.groups = []; }
    const colls = new Set();
    for (const k of changed) for (const c of PART_COLLS[k]) colls.add(c);
    const snap = vcadToSnapshot(v, { fields: fieldsNow(), blobMin, prev: restPrev() });
    if (changed.has('meta') || !A.getField(R('meta'), 'schema')) {
      const meta = R('meta');
      A.setField(meta, 'schema', MODEL_SCHEMA);
      for (const [f, val] of Object.entries(snap.meta)) if (val !== undefined) A.setField(meta, f, val);
    }
    for (const [key, bytes] of Object.entries(snap.blobs)) putBlob(key, bytes);
    const extOwned = (key) => (key.startsWith('doc:') ? F.doc.has(key.slice(4)) : key.startsWith('prj:') ? F.project.has(key.slice(4)) : false);
    for (const c of REST_COLLECTIONS) {
      if (!colls.has(c)) continue;
      const C = R(c), want = snap[c];
      for (const key of A.keys(C)) if (!Object.hasOwn(want, key) && (c !== 'ext' || extOwned(key))) A.remove(C, key);
      for (const [key, rec] of Object.entries(want)) {
        if (!A.record(C, key)) A.putRecord(C, key, rec, { owned: true });
        else A.patchRecord(C, key, rec, { owned: true });
      }
    }
  }

  // ---------------------------------------------------------------- yerel olaylar
  const unhook = registerCommitHook(({ doc: d, kind, op }) => {
    // Yalnız uzak tür ('remote') atlanır: bağlamanın kendi yazımları köken (origin) ile ayrılır. Uygulama sırasında gelen
    // yerel tür (ör. uzak adıma tepki veren eklenti commit'i) gerçek bir yerel adımdır: kuyruğa alınır, uygulama bitince yazılır.
    if (destroyed || !LOCAL_KINDS.has(kind)) return;
    const sp = spaceOfDoc(d);
    if (sp == null) return;
    // uygulama sırasındaki 'change' olayı zaten yok sayılır: skipChange işaretlenmez (sonraki gerçek olayı yutmasın)
    if (applying) { queued.push([d, sp, op]); return; }
    if (d === doc) skipChange.add(d);
    writeLocal(d, sp, op);
  });

  const offChange = doc.on((kind) => {
    if (destroyed || applying) return;
    // Oturum sürerken yerel olarak başka dosya açıldı: ortak belgenin üstüne yazılmaz; varsayılan olarak bağlama kopar
    // (oturum arayüzü onLocalLoad ile başka davranış seçebilir, ör. resync()).
    if (kind === 'load') { rebuildIndex(); if (opts.onLocalLoad) opts.onLocalLoad(binding); else { stats.detached = true; binding.destroy(); } return; }
    if (kind !== 'change') return;
    if (skipChange.delete(doc)) return;
    const F = fieldSets(fieldsNow());
    stats.localTx++;
    A.transact(crdtDoc, () => {
      syncOrder(doc, MODEL_SPACE, F);
      for (const L of doc.layouts || []) if (L._doc) syncOrder(L._doc, String(L.name), F);
      syncLayoutNames(F); // commit dışı pafta ekleme / ad değiştirme / silme: nesneleri eski adla kalmasın
      writeRest(F);
    }, origin);
  });

  // ---------------------------------------------------------------- CRDT → yerel
  let pending = new Map(); // koleksiyon → Map(anahtar → {action, fields:Set})
  const waiting = new Map(); // eksik blob anahtarı → Set(uid)
  const deferred = new Set(); // eksik olduğu için ertelenen kayıtlar: tamamlanınca yerleri de yeniden hesaplanır
  const offObserve = A.observe(crdtDoc, ['meta', ...COLLECTIONS, 'blobs'], (changes, o) => {
    if (o === origin || destroyed) return;
    for (const ch of changes) {
      if (ch.coll === 'blobs') {
        const us = waiting.get(ch.key);
        if (us && ch.action !== 'delete') { waiting.delete(ch.key); for (const u of us) note('entities', u, 'update', ['g']); }
        continue;
      }
      // koleksiyon düzeyinde 'update' = kayıt bütün olarak yenilendi (tür değişimi): bütün alanlar değişmiş sayılır ('*')
      note(ch.coll, ch.key, ch.action, ch.fields ?? (ch.action === 'update' ? ['*'] : null));
    }
  });
  function note(c, key, action, fields) {
    if (!pending.has(c)) pending.set(c, new Map());
    const m = pending.get(c), cur = m.get(key);
    if (!cur) { m.set(key, { action, fields: new Set(fields || []) }); return; }
    if (action !== 'update') cur.action = action;
    for (const f of fields || []) cur.fields.add(f);
  }
  // Yjs: 'update' olayı işlemin gözlemcilerinden SONRA gelir → işlem başına tek uygulama
  // Bağlamanın uzak uygulama SIRASINDA yaptığı yazım yansımadır (olmamalı): echoWrites sayılır, sınama 0 bekler.
  const offUpdate = A.onUpdate(crdtDoc, (u, o) => {
    if (o === origin) { if (applying) stats.echoWrites++; return; }
    if (destroyed || applying) return;
    applying++;
    try {
      for (let guard = 0; pending.size && guard < 16; guard++) { const p = pending; pending = new Map(); applyRemote(p); }
    } finally { endApply(); }
  });

  /** CRDT'den (yalnız geri kalan koleksiyonlar + başvurulan nesne taslakları) vcad; taslak sırası → uid */
  function readRest() {
    const meta = A.fields(R('meta'));
    const snap = { schema: meta.schema ?? MODEL_SCHEMA, meta: jsonClone({ ...meta, schema: undefined }), blobs: {}, entities: {} };
    for (const c of REST_COLLECTIONS) {
      const C = R(c), out = {};
      for (const key of A.keys(C)) { const r = A.record(C, key); if (r) out[key] = jsonClone(A.fields(r)); }
      snap[c] = out;
    }
    const refs = new Set();
    for (const r of Object.values(snap.constraints)) for (const f of ['a', 'b', 'm']) if (r.c?.[f]?.uid) refs.add(r.c[f].uid);
    for (const r of Object.values(snap.groups)) for (const u of r.m || []) refs.add(u);
    for (const u of [...refs].sort()) snap.entities[u] = { k: keyBetween(null, null), sp: MODEL_SPACE, t: STUB, g: {} };
    const bc = blobsColl();
    for (const key of A.keys(bc)) { const b = A.getBinary(bc, key); if (b) snap.blobs[key] = b; }
    const local = { docExt: {} };
    const { vcad } = snapshotToVcad(snap, { local, fields: fieldsNow() });
    return { vcad, stubUids: vcad.entities.map((e) => e.uid) };
  }

  /** Nesne kaydı → nesne (kopya). Eksik blob varsa nesne yine kurulur, uid blob beklemeye alınır. */
  function readEntity(uid, f) {
    const missing = new Set();
    const rec = { ...f, g: unblobify(f.g, getBlob, missing), ...(f.x ? { x: unblobify(f.x, getBlob, missing) } : {}) };
    for (const key of missing) { stats.missingBlobs++; if (!waiting.has(key)) waiting.set(key, new Set()); waiting.get(key).add(uid); }
    return jsonClone(entityFromGroups(uid, rec));
  }

  const sameMapContent = (map, entries) => map.size === entries.length && entries.every(([k, v]) => map.has(k) && canon(map.get(k)) === canon(v));
  /** Map'i yerinde yeniden kurar (paftalar aynı Map'i paylaşır: paperDoc) */
  const refill = (map, entries) => { map.clear(); for (const [k, v] of entries) map.set(k, v); };

  function applyRest(vcad, changed) {
    let blocksChanged = false, any = false;
    if (changed.has('meta')) {
      if (vcad.units != null && doc.units !== vcad.units) { doc.units = vcad.units; any = true; }
      if (vcad.ltscale != null && doc.ltscale !== vcad.ltscale) { doc.ltscale = vcad.ltscale; any = true; }
      if (doc.psltscale !== vcad.psltscale) { doc.psltscale = vcad.psltscale; any = true; }
      for (const L of doc.layouts || []) if (L._doc) { L._doc.units = doc.units; L._doc.ltscale = doc.ltscale; L._doc.psltscale = doc.psltscale; }
    }
    if (changed.has('layers')) {
      const entries = [];
      for (const L of vcad.layers) {
        const cur = doc.layers.get(L.name), next = { off: false, frozen: false, locked: false, ...L };
        if (cur) { for (const k of Object.keys(cur)) delete cur[k]; Object.assign(cur, next); entries.push([L.name, cur]); } else entries.push([L.name, next]);
      }
      refill(doc.layers, entries);
      doc.addLayer('0', '#ffffff');
      any = true;
    }
    if (changed.has('ltypes')) {
      const entries = vcad.ltypes.map((x) => [x.key, x.def]);
      if (!sameMapContent(doc.ltypes, entries)) { refill(doc.ltypes, entries); blocksChanged = any = true; }
    }
    if (changed.has('styles')) {
      const entries = vcad.textStyles.filter((s) => s?.name).map((s) => [String(s.name).toUpperCase(), s]);
      if (!sameMapContent(doc.textStyles, entries)) { refill(doc.textStyles, entries); blocksChanged = any = true; }
    }
    if (changed.has('blocks')) {
      const entries = vcad.blocks.map((b) => [b.name, b]);
      if (!sameMapContent(doc.blocks, entries)) { refill(doc.blocks, entries); blocksChanged = any = true; }
    }
    if (changed.has('layouts')) {
      const next = [];
      for (const L of vcad.layouts) {
        const cur = (doc.layouts || []).find((x) => String(x.name) === String(L.name));
        const { entities, ...head } = L;
        if (cur) {
          for (const k of Object.keys(cur)) if (k !== '_doc' && k !== 'entities') delete cur[k];
          Object.assign(cur, head);
          if (cur._doc) loadVpItems(cur._doc, cur); // r6-pafta: pencere öğeleri yeni listeye bağlanır
          next.push(cur);
        } else next.push({ ...head, entities: [] });
      }
      doc.layouts = next;
      layNames = namesNow();
      any = true;
    }
    return { blocksChanged, any };
  }

  /** Pafta yoksa (eşzamanlı silinmiş) nesne kaybolmasın: pafta yeniden kurulur (model.js snapshotToVcad ile aynı kural) */
  function ensureLayout(sp) {
    let L = layoutByName(sp);
    if (!L) {
      L = { name: sp, tab: (doc.layouts || []).reduce((a, l) => Math.max(a, (l.tab ?? 0) + 1), 1), entities: [], viewports: [] };
      doc.layouts = [...(doc.layouts || []), L];
    }
    return L;
  }

  /** (k, uid) sırasına göre yerleştirme: list = uid listesi döndüren erişimci */
  function placeSorted(arr, uidAt, items) {
    // items: [{uid, val}] — arr'dan önceden çıkarılmış olmalı
    const keyCache = new Map();
    const key = (u) => { if (!keyCache.has(u)) keyCache.set(u, kOf(u) ?? ''); return keyCache.get(u); };
    items.sort((a, b) => compareOrder(key(a.uid), a.uid, key(b.uid), b.uid));
    for (const it of items) {
      let lo = 0, hi = arr.length;
      const ku = key(it.uid);
      while (lo < hi) { const mid = (lo + hi) >> 1; const u = uidAt(arr[mid]); if (compareOrder(key(u), u, ku, it.uid) < 0) lo = mid + 1; else hi = mid; }
      arr.splice(lo, 0, it.val);
    }
  }

  function placeInDoc(d, uids) {
    if (!uids.size) return false;
    const ids = new Set();
    for (const u of uids) { const v = index.get(u); if (v && !v.raw && d.items.get(v.id)?.e?.uid === u) ids.add(v.id); }
    if (!ids.size) return false;
    const uidOf = (id) => d.items.get(id)?.e?.uid;
    if (ids.size <= 64) { // hızlı yol: zaten yerinde mi (çoğu uzak ekleme sona gelir ve sonda kalır)
      let fine = true;
      for (const id of ids) {
        const i = d.order.indexOf(id), u = uidOf(id), k = kOf(u) ?? '';
        const pu = i > 0 ? uidOf(d.order[i - 1]) : null, nu = i >= 0 && i < d.order.length - 1 ? uidOf(d.order[i + 1]) : null;
        if (i < 0 || (pu && compareOrder(kOf(pu) ?? '', pu, k, u) >= 0) || (nu && compareOrder(k, u, kOf(nu) ?? '', nu) >= 0)) { fine = false; break; }
      }
      if (fine) return false;
    }
    const before = d.order.slice();
    if (ids.size > 64) {
      const keyCache = new Map(d.order.map((id) => { const u = uidOf(id); return [id, [kOf(u) ?? '', u]]; }));
      d.order.sort((a, b) => { const [ka, ua] = keyCache.get(a), [kb, ub] = keyCache.get(b); return compareOrder(ka, ua, kb, ub); });
    } else {
      const rest = d.order.filter((id) => !ids.has(id));
      placeSorted(rest, uidOf, [...ids].map((id) => ({ uid: uidOf(id), val: id })));
      d.order.length = 0;
      for (const id of rest) d.order.push(id);
    }
    return d.order.length !== before.length || d.order.some((id, i) => id !== before[i]);
  }

  function applyRemote(p) {
    stats.remoteTx++;
    const label = opts.remoteLabel ?? t('Eş değişikliği');
    const changedRest = new Set([...p.keys()].filter((c) => c !== 'entities'));
    let rest = null;
    const getRest = () => (rest ||= readRest());
    let blocksChanged = false, restAny = false;
    if (PHASE1.some((c) => changedRest.has(c))) { ({ blocksChanged, any: restAny } = applyRest(getRest().vcad, changedRest)); }

    // nesneler
    const ents = p.get('entities');
    const perDoc = new Map(); // belge → değişiklikler
    const place = new Map(); // belge → Set(uid)
    const rawTouched = new Set();
    const pushCh = (d, ch) => { if (!perDoc.has(d)) perDoc.set(d, []); perDoc.get(d).push(ch); };
    const toPlace = (d, u) => { if (!place.has(d)) place.set(d, new Set()); place.get(d).add(u); };
    const rawRemove = (sp, uid) => { const L = layoutByName(sp); const i = L ? L.entities.findIndex((e) => e?.uid === uid) : -1; if (i >= 0) { L.entities.splice(i, 1); rawTouched.add(L); } };
    const added = [];
    let structural = false;
    if (ents) {
      const C = coll();
      for (const [uid, { action, fields }] of ents) {
        const r = A.record(C, uid);
        const loc = locate(uid, action === 'add' || action === 'delete');
        if (!r) {
          if (!loc) continue;
          structural = true;
          if (loc.raw) rawRemove(loc.sp, uid);
          else { const d = docOfSpace(loc.sp); const it = d?.items.get(loc.id); if (it) pushCh(d, { id: loc.id, before: structuredClone(it.e), after: null }); }
          continue;
        }
        const f = A.fields(r);
        // Eksik kayıt (tür, geometri ya da sıra anahtarı yok): sırasız teslimde Yjs silme kümesini hemen uygular, yerine geçen alan
        // değeri önceki güncelleme gelene dek bekler. Geçici durum yerel nesneye yazılmaz; alan gelince yeniden uygulanır.
        if (typeof f.t !== 'string' || f.g == null || typeof f.g !== 'object' || !validOrderKey(f.k)) { stats.incomplete++; deferred.add(uid); continue; }
        const sp = typeof f.sp === 'string' ? f.sp : MODEL_SPACE;
        const e = readEntity(uid, f);
        let cur = loc;
        if (cur && cur.sp !== sp) { // alan değişti: eski alandan çıkar
          structural = true;
          if (cur.raw) rawRemove(cur.sp, uid);
          else { const d = docOfSpace(cur.sp); const it = d?.items.get(cur.id); if (it) pushCh(d, { id: cur.id, before: structuredClone(it.e), after: null }); }
          cur = null;
        }
        if (sp !== MODEL_SPACE) ensureLayout(sp);
        const L = sp === MODEL_SPACE ? null : layoutByName(sp);
        const d = sp === MODEL_SPACE ? doc : L._doc || null;
        const reorder = deferred.delete(uid) || action === 'add' || fields.has('*') || fields.has('k') || fields.has('sp');
        if (!d) { // açılmamış pafta: ham nesne dizisi
          const i = L.entities.findIndex((x) => x?.uid === uid);
          if (i >= 0) {
            if (canon(L.entities[i]) !== canonicalJson(e)) { L.entities[i] = e; rawTouched.add(L); }
            if (reorder) { const [x] = L.entities.splice(i, 1); placeSorted(L.entities, (o) => o?.uid, [{ uid, val: x }]); rawTouched.add(L); }
          } else { placeSorted(L.entities, (o) => o?.uid, [{ uid, val: e }]); rawTouched.add(L); structural = true; }
          index.set(uid, { sp, raw: true });
          continue;
        }
        if (cur) {
          const it = d.items.get(cur.id);
          if (canon(it.e) !== canonicalJson(e)) pushCh(d, { id: cur.id, before: structuredClone(it.e), after: e });
          if (reorder) toPlace(d, uid);
        } else {
          const id = newItemId();
          pushCh(d, { id, before: null, after: e });
          added.push([uid, sp, id]);
          toPlace(d, uid);
          structural = true;
        }
      }
    }
    for (const [d, list] of perDoc) {
      stats.remoteChanges += list.length;
      d.commit(label, list, null, { remote: true, peer: opts.remotePeer ?? null });
    }
    for (const [uid, sp, id] of added) index.set(uid, { sp, id });
    for (const [d, us] of place) if (placeInDoc(d, us)) d.emit('change');

    // başvurulu veri: kısıtlar, gruplar (yerel kimlikle), eklenti verisi
    if (PHASE3.some((c) => changedRest.has(c)) || (structural && ((doc.constraints?.length) || doc.groups?.size || A.size(R('constraints')) || A.size(R('groups'))))) {
      const { vcad, stubUids } = getRest();
      const localId = (i) => { const u = stubUids[i]; const v = u != null ? locate(u) : null; return v && !v.raw && v.sp === MODEL_SPACE ? v.id : null; };
      if (changedRest.has('constraints') || structural) {
        const next = [];
        for (const c of vcad.constraints) {
          const a = localId(c.a?.id), b = c.b ? localId(c.b.id) : undefined, m = c.m ? localId(c.m.id) : undefined;
          if (a == null || b === null || m === null) continue;
          next.push({ ...c, a: { ...c.a, id: a }, ...(c.b ? { b: { ...c.b, id: b } } : {}), ...(c.m ? { m: { ...c.m, id: m } } : {}) });
        }
        if (canon(next) !== canon(doc.constraints || [])) { doc.constraints = next; restAny = true; }
        const maxId = next.reduce((a, c) => (Number.isFinite(c.id) ? Math.max(a, c.id) : a), 0);
        if (maxId > (doc._cid || 0)) doc._cid = maxId;
      }
      if (changedRest.has('groups') || structural) {
        const map = new Map(stubUids.map((_, i) => [i, localId(i)]).filter(([, id]) => id != null));
        const before = canon(serializeGroups(doc));
        restoreGroups(doc, vcad.groups, map);
        if (canon(serializeGroups(doc)) !== before) restAny = true;
      }
      if (changedRest.has('ext')) {
        for (const key of p.get('ext').keys()) {
          if (key.startsWith('doc:')) {
            const k = key.slice(4), hook = (EXT.nativeHooks || []).find((x) => x.key === k);
            if (hook) { try { hook.load(doc, vcad.docExt?.[k]); restAny = true; } catch (err) { console.warn('Eklenti proje kancası hatası', err); } }
          } else if (key.startsWith('prj:')) {
            try { opts.onProject?.(key.slice(4), vcad[key.slice(4)]); } catch (err) { console.warn('Ortak çalışma proje alanı', err); }
          }
        }
      }
    }

    if (blocksChanged) { doc.rebuildAll(); for (const L of doc.layouts || []) L._doc?.rebuildAll(); }
    if (rawTouched.size || (restAny && !perDoc.size)) {
      // nesne değişikliği olmayan uzak adım (katman, blok, kısıt …): günlüğe ve dinleyicilere yine bildirilir
      doc.commit(label, [], { collab: true }, { remote: true, peer: opts.remotePeer ?? null });
    }
  }

  // ---------------------------------------------------------------- başlangıç
  function resync() {
    const F = fieldsNow();
    const extra = {};
    const pd = opts.project?.() || {};
    for (const key of fieldSets(F).project) if (pd[key] !== undefined) extra[key] = pd[key];
    stats.localTx++;
    vcadToCrdt(A, crdtDoc, doc.toNative(extra), { fields: F, blobMin, origin });
    lastSig = null;
    rebuildIndex();
  }

  function join() {
    const F = fieldsNow();
    const local = { docExt: {} };
    for (const k of EXT.nativeHooks || []) { try { const v = k.save(doc); if (v !== undefined) local.docExt[k.key] = v; } catch { /* yok say */ } }
    Object.assign(local, opts.project?.() || {});
    const { vcad, report } = crdtToVcad(A, crdtDoc, { local, fields: F });
    applying++;
    try {
      doc.loadNative(vcad, doc.name);
      for (const key of fieldSets(F).project) if (vcad[key] !== undefined) { try { opts.onProject?.(key, vcad[key]); } catch (err) { console.warn('Ortak çalışma proje alanı', err); } }
    } finally { endApply(false); }
    rebuildIndex();
    lastSig = null;
    flushQueued(); // yükleme sırasında bir dinleyicinin yaptığı yerel adım (dizin kurulduktan sonra)
    return report;
  }

  let joinReport = null;
  const mode = opts.mode ?? 'publish';
  if (mode === 'publish') resync();
  else if (mode === 'join') joinReport = join();
  else rebuildIndex();

  const binding = {
    origin,
    stats,
    joinReport,
    /** Yerel belgenin tamamını CRDT'ye fark olarak yazar (yerel kazanır; yeniden bağlanma/onarım için) */
    resync,
    /** CRDT'yi yerel belgeye baştan yükler (geri al yığınları sıfırlanır) */
    reload: () => (binding.joinReport = join()),
    isApplying: () => applying > 0,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unhook(); offChange(); offObserve(); offUpdate();
      pending.clear(); waiting.clear(); skipChange.clear(); queued.length = 0; deferred.clear(); kCache.clear();
    },
  };
  return binding;
}

/**
 * Yerel belge ile CRDT aynı içeriği mi taşıyor (sınama / tanılama). İki taraf kanonik biçimde (model.js canonicalVcad)
 * karşılaştırılır; yalnız senkronize edilen veri (nesneler, katman, blok, kısıt, grup, pafta, sıra) dikkate alınır.
 * @returns {{equal: boolean, diff: string[]}} diff: farklı bölümlerin adları
 */
export function compareDocToCrdt(doc, crdtDoc, { A = defaultAdapter, fields = [] } = {}) {
  const left = vcadToSnapshot(doc.toNative(), { fields });
  const right = vcadToSnapshot(crdtToVcad(A, crdtDoc, { fields }).vcad, { fields });
  const diff = [];
  const norm = (snap, c) => {
    if (c === 'meta') return canon(snap.meta);
    const recs = Object.entries(snap[c]).map(([k, r]) => [k, { ...r, k: undefined }]);
    const order = Object.entries(snap[c]).sort(([ka, a], [kb, b]) => compareOrder(a.k ?? '', ka, b.k ?? '', kb)).map(([k]) => k);
    return canon({ recs: Object.fromEntries(recs), order });
  };
  for (const c of ['meta', ...COLLECTIONS]) if (norm(left, c) !== norm(right, c)) diff.push(c);
  return { equal: diff.length === 0, diff };
}
