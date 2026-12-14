// Ortak çalışma veri modeli — saf mantık, DOM yok. .vcad (CadDocument.toNative() çıktısı) ↔ anlık görüntü ↔ CRDT.
//
// Üç katman:
//   1. vcad      : bugünkü proje biçimi (src/document.js toNative/loadNative, src/vcad-migrate.js v2).
//   2. anlık görüntü (snapshot): CRDT'nin düz JSON karşılığı; koleksiyon → anahtar → kayıt → alan grubu.
//   3. CRDT      : src/collab/crdt-adapter.js arkasındaki belge (bugün Yjs 13).
// vcad → snapshot → CRDT → snapshot → vcad gidiş-dönüşü CadDocument'ı aynı bırakır (UID, katman, blok, kısıt, grup, sıra).
//
// Kimlik: her kayıt kalıcı bir anahtarla tutulur. Nesne, katman, blok → UID (src/uid.js); pafta → ad; yazı stili → büyük
// harfli ad; çizgi tipi → anahtar; grup → büyük harfli ad; kısıt → kendi UID'si ya da YAPISININ özeti (tür + başvurular;
// değer/ifade/ad gibi değişebilen alanlar özete girmez, ayrı 'v' alanında son yazan kazanır). Oturum kimlikleri
// (idMap, kısıt/grup başvuruları) modele girmez: başvurular UID'ye çevrilir, geri dönüşte yeniden numaralanır.
//
// Sıra: sıralı her koleksiyonda kayıt 'k' alanında kesirli anahtar taşır (src/collab/fracindex.js); sıra (k, anahtar).
//
// Alan grubu kuralı (plan §6 K-C3 "alan grubu LWW"): nesnenin alanları gruplara ayrılır, her grup TEK değer olarak yazılır.
//   g  geometri ve diğer her şey (bilinmeyen alanlar da buraya: geometriyle birlikte bütün kalır, asla karışmaz)
//   s  görünüm: katman, renk, çizgi tipi/ölçeği, çizgi kalınlığı, saydamlık, görünürlük
//   x  metin içeriği ve yazı stili
//   f:<anahtar>  registerCollabField({scope:'entity'}) ile katılan eklenti alanı (kendi grubu)
// İki eş aynı polyline'ın farklı köşelerini değiştirirse geometri bir eşinkine eşit olur; biri rengi, öbürü konumu
// değiştirirse ikisi de korunur. Eşzamanlı silme düzenlemeyi yener.
//
// Eklenti verisi: docExt[anahtar] ve proje düzeyi alanlar (panels …) yalnız registerCollabField ile katılırsa senkronize
// edilir; katılmayanlar yerelde kalır ve unsyncedKeys() ile listelenir (arayüz bunu gösterir).
// Eşlerin eklenti kümesi farklı olabilir (plan §6 K-C7): bir eş KENDİ kaydetmediği alanın senkronize verisini asla silmez
// (ext 'doc:'/'prj:' kaydı ve nesnenin 'f:' alanı korunur; CRDT'de 'f:' olarak duran alan geometriye karışmaz).
import { validUid } from '../uid.js';
import { VCAD_FORMAT, VCAD_VERSION } from '../vcad-migrate.js';
import { gkey } from '../groups.js';
import { sha256Hex, canonicalJson } from '../plugin-host.js';
import { stableOrderKeys, compareOrder, validOrderKey } from './fracindex.js';
import { blobify, unblobify, blobRefsOf, isBlobRef, BLOB_REF, BLOB_MIN } from './blobs.js';
import { STYLE_KEYS, TEXT_KEYS, VCAD_KEYS, LOCAL_KEYS, normalizeCollabField, fieldSets, validEntityFieldKey } from './fields.js';
import { t } from '../i18n.js';

export { STYLE_KEYS, TEXT_KEYS, VCAD_KEYS, LOCAL_KEYS, normalizeCollabField };

export const MODEL_SCHEMA = 1;
export const COLLECTIONS = Object.freeze(['layers', 'ltypes', 'styles', 'blocks', 'layouts', 'entities', 'constraints', 'groups', 'ext']);
export const ROOTS = Object.freeze(['meta', ...COLLECTIONS, 'blobs']);
export const MODEL_SPACE = '';

const STYLE = new Set(STYLE_KEYS), TEXT = new Set(TEXT_KEYS);

/** JSON normalleştirme (RFC 8259): undefined/işlev düşer, NaN/Infinity → null, -0 → 0, tipli dizi → düz nesne */
export const jsonClone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ------------------------------------------------------------------ nesne ↔ kayıt

/**
 * Nesneyi alan gruplarına ayırır. e: JSON-normal nesne (değiştirilmez). @returns kayıt alanları {t, g, s?, x?, 'f:…'?}
 * (k ve sp çağıran tarafından eklenir). entityFields: yerelde kayıtlı nesne alanları; foreign: CRDT'de bu nesnede zaten
 * 'f:' olarak duran (başka eşin kaydettiği) alanlar — onlar da 'f:'ye yazılır, 'g'ye karışmaz.
 */
export function entityGroups(e, entityFields = new Set(), foreign = null) {
  const g = {}, s = {}, x = {}, rec = { t: e.type };
  let hs = false, hx = false;
  for (const [key, v] of Object.entries(e)) {
    if (key === 'uid' || key === 'type' || v === undefined) continue;
    if (STYLE.has(key)) { s[key] = v; hs = true; } else if (TEXT.has(key)) { x[key] = v; hx = true; } else if (entityFields.has(key) || foreign?.has(key)) rec['f:' + key] = v;
    else g[key] = v;
  }
  rec.g = g;
  if (hs) rec.s = s;
  if (hx) rec.x = x;
  return rec;
}

/** Kayıt alanlarından nesne (yeni nesne; değerler kopyalanmaz — çağıran gerekiyorsa jsonClone eder) */
export function entityFromGroups(uid, rec) {
  const e = { uid, type: rec.t };
  if (rec.g) Object.assign(e, rec.g);
  if (rec.s) Object.assign(e, rec.s);
  if (rec.x) Object.assign(e, rec.x);
  for (const [f, v] of Object.entries(rec)) if (f.startsWith('f:') && v !== undefined && validEntityFieldKey(f.slice(2))) e[f.slice(2)] = v;
  return e;
}

const omit = (o, ...keys) => { const r = { ...o }; for (const k of keys) delete r[k]; return r; };
// [kayıt anahtarı, sıra anahtarı, değer]; prev: önceki sıra anahtarları (anahtar → k), korunabilenler korunur
const withKeys = (list, keyOf, prev) => {
  const keys = list.map((v, i) => keyOf(v, i));
  const ks = stableOrderKeys(keys, prev ? (k) => prev.get(k) : undefined);
  return list.map((v, i) => [keys[i], ks[i], v]);
};

// Kısıtın kimliği (yapısı): tür + başvurular (+ varsa kendi UID'si). Değer, ifade, ad, kilit … 'v' alanındadır: eşzamanlı
// değer düzenlemesi aynı kaydın 'v' alanında son yazan kazanır (iki çelişkili kısıt oluşmaz).
const CONSTRAINT_IDENT = ['type', 'uid', 'a', 'b', 'm'];
const constraintIdentity = (c) => { const o = {}; for (const f of CONSTRAINT_IDENT) if (c[f] !== undefined) o[f] = c[f]; return o; };

// ------------------------------------------------------------------ vcad → anlık görüntü

/**
 * vcad → anlık görüntü. opts.fields: registerCollabField tanımları; opts.blobMin: blob eşiği (bayt);
 * opts.prev: önceki sıra anahtarları {koleksiyon: Map(anahtar → k)} (orderKeysOf) — verilirse sırası değişmeyen kayıtlar
 * anahtarını korur (fark yazımında yalnız gerçekten taşınan kayıt yazılır); prev.entityFields: Map(uid → Set) CRDT'de
 * nesnede 'f:' olarak duran alanlar (başka eşin eklenti alanı yerelde kayıtlı olmasa da 'f:' grubunda kalır).
 * @returns {{schema, meta, layers, ltypes, styles, blocks, layouts, entities, constraints, groups, ext, blobs}}
 *   (koleksiyonlar düz nesne: anahtar → kayıt; blobs: anahtar → Uint8Array)
 */
export function vcadToSnapshot(vcad, { fields = [], blobMin = BLOB_MIN, prev = null } = {}) {
  if (!vcad || typeof vcad !== 'object') throw new Error(t('Ortak çalışma: geçersiz proje verisi'));
  const v = jsonClone(vcad);
  const F = fieldSets(fields);
  const blobs = {};
  const put = (k, bytes) => { if (!blobs[k]) blobs[k] = bytes; };
  const bl = (val) => blobify(val, put, { min: blobMin });
  const snap = { schema: MODEL_SCHEMA, meta: {}, blobs };
  for (const c of COLLECTIONS) snap[c] = {};

  snap.meta = { uid: v.uid, units: v.units ?? 4, ltscale: v.ltscale ?? 1, psltscale: v.psltscale === 0 ? 0 : 1, header: v.header ?? {} };
  if (!validUid(v.uid)) throw new Error(t('Ortak çalışma: belgenin kalıcı kimliği (UID) yok'));

  const taken = new Set();
  const uniqueKey = (base) => { let k = base, i = 1; while (taken.has(k)) k = base + '#' + ++i; taken.add(k); return k; };

  for (const [key, k, L] of withKeys((v.layers || []).filter((L) => L?.name != null), (L) => uniqueKey(validUid(L.uid) ? L.uid : 'n:' + L.name), prev?.layers)) {
    snap.layers[key] = { k, n: L.name, p: omit(L, 'name') };
  }
  taken.clear();
  for (const [key, k, lt] of withKeys((v.ltypes || []).filter((x) => x?.key != null), (x) => uniqueKey(String(x.key)), prev?.ltypes)) snap.ltypes[key] = { k, d: lt.def ?? null };
  taken.clear();
  for (const [key, k, st] of withKeys((v.textStyles || []).filter((x) => x?.name != null), (x) => uniqueKey(String(x.name).toUpperCase()), prev?.styles)) snap.styles[key] = { k, d: st };
  taken.clear();
  for (const [key, k, b] of withKeys((v.blocks || []).filter((b) => b?.name != null), (b) => uniqueKey(validUid(b.uid) ? b.uid : 'n:' + b.name), prev?.blocks)) {
    snap.blocks[key] = { k, h: omit(b, 'entities'), b: bl({ e: b.entities ?? null }) };
  }
  taken.clear();
  for (const [key, k, L] of withKeys((v.layouts || []).filter((L) => L?.name != null), (L) => uniqueKey(String(L.name)), prev?.layouts)) {
    snap.layouts[key] = { k, h: omit(L, 'entities', 'viewports'), ...(L.viewports !== undefined ? { v: L.viewports } : {}) };
  }

  // nesneler: model alanı + paftalar tek UID kapsamı
  const seen = new Set();
  const addSpace = (list, sp) => {
    const pe = prev?.entities;
    const ks = stableOrderKeys(list.map((e) => e?.uid), pe ? (u) => pe.get(u) : undefined);
    list.forEach((e, i) => {
      if (!e || typeof e !== 'object') return;
      if (!validUid(e.uid) || seen.has(e.uid)) throw new Error(t('Ortak çalışma: nesne UID eksik ya da yinelenmiş ({uid})', { uid: String(e.uid) }));
      seen.add(e.uid);
      const rec = entityGroups(e, F.entity, prev?.entityFields?.get(e.uid));
      rec.g = bl(rec.g);
      if (rec.x) rec.x = bl(rec.x);
      snap.entities[e.uid] = { k: ks[i], sp, ...rec };
    });
  };
  const model = v.entities || [];
  addSpace(model, MODEL_SPACE);
  for (const L of v.layouts || []) if (L?.name != null) addSpace(L.entities || [], String(L.name));

  // oturum kimliği → UID (idMap[i] ↔ entities[i])
  const idToUid = new Map();
  (v.idMap || []).forEach((id, i) => { const u = model[i]?.uid; if (u) idToUid.set(id, u); });
  const ref = (r) => (r && idToUid.has(r.id) ? { ...omit(r, 'id'), uid: idToUid.get(r.id) } : null);

  taken.clear();
  const cons = [];
  for (const c of v.constraints || []) {
    if (!c?.a) continue;
    const a = ref(c.a), b = c.b ? ref(c.b) : undefined, m = c.m ? ref(c.m) : undefined;
    if (!a || b === null || m === null) continue; // loadNative da başvurusu kopuk kısıtı düşürür
    const body = { ...omit(c, 'a', 'b', 'm'), a, ...(b ? { b } : {}), ...(m ? { m } : {}) };
    cons.push(body);
  }
  for (const [key, k, c] of withKeys(cons, (c) => uniqueKey(validUid(c.uid) ? c.uid : 'h' + sha256Hex(canonicalJson(constraintIdentity(c))).slice(0, 32)), prev?.constraints)) {
    const ident = constraintIdentity(c), rest = omit(c, ...CONSTRAINT_IDENT);
    snap.constraints[key] = { k, c: ident, ...(Object.keys(rest).length ? { v: rest } : {}) };
  }

  taken.clear();
  for (const [key, k, g] of withKeys((v.groups || []).filter((g) => g?.name), (g) => uniqueKey(gkey(g.name)), prev?.groups)) {
    snap.groups[key] = { k, d: omit(g, 'ids'), m: (g.ids || []).map((id) => idToUid.get(id)).filter(Boolean) };
  }

  for (const key of F.doc) if (v.docExt?.[key] !== undefined) snap.ext['doc:' + key] = { v: bl({ d: v.docExt[key] }) };
  for (const key of F.project) if (v[key] !== undefined) snap.ext['prj:' + key] = { v: bl({ d: v[key] }) };
  return snap;
}

/** Senkronize EDİLMEYEN veri: kayıtlı olmayan docExt anahtarları ve proje düzeyi alanlar (yerel alanlar hariç) */
export function unsyncedKeys(vcad, fields = []) {
  const F = fieldSets(fields);
  return {
    docExt: Object.keys(vcad?.docExt || {}).filter((k) => vcad.docExt[k] !== undefined && !F.doc.has(k)).sort(),
    project: Object.keys(vcad || {}).filter((k) => vcad[k] !== undefined && !VCAD_KEYS.includes(k) && !LOCAL_KEYS.includes(k) && !F.project.has(k)).sort(),
  };
}

// ------------------------------------------------------------------ anlık görüntü → vcad

const sorted = (coll) => Object.entries(coll || {}).filter(([, r]) => r && typeof r === 'object')
  .sort(([ka, a], [kb, b]) => compareOrder(validOrderKey(a.k) ? a.k : '', ka, validOrderKey(b.k) ? b.k : '', kb));

/**
 * Anlık görüntü → vcad. opts.local: senkronize edilmeyen yerel veri (ör. önceki vcad'in docExt'i ve proje alanları; aynen
 * korunur, senkronize alan varsa onun değeri yazılır). opts.fields: yerelde kayıtlı alanlar — bunların yerel kopyası
 * ALINMAZ (değeri yalnız CRDT'den gelir; başka eşin sildiği senkronize alan yerel kopyadan geri dirilmez).
 * @returns {{vcad, report: {duplicateLayers, duplicateBlocks, orphanEntities, droppedConstraints, droppedMembers, missingBlobs}}}
 */
export function snapshotToVcad(snap, { local = null, fields = [] } = {}) {
  const F = fieldSets(fields);
  const report = { duplicateLayers: [], duplicateBlocks: [], orphanEntities: [], droppedConstraints: [], droppedMembers: 0, missingBlobs: [] };
  const missing = new Set();
  const get = (k) => snap.blobs?.[k];
  const ub = (val) => unblobify(val, get, missing);
  const m = snap.meta || {};

  // katman / blok adları tekil olmalı (eşzamanlı aynı adla oluşturma): sırada ilk gelen kalır, diğerleri raporlanır
  const layers = [], lnames = new Set();
  for (const [key, r] of sorted(snap.layers)) {
    if (lnames.has(r.n)) { report.duplicateLayers.push(key); continue; }
    lnames.add(r.n); layers.push({ name: r.n, ...(r.p || {}) });
  }
  const blocks = [], bnames = new Set();
  for (const [key, r] of sorted(snap.blocks)) {
    const h = r.h || {};
    if (bnames.has(h.name)) { report.duplicateBlocks.push(key); continue; }
    bnames.add(h.name);
    const body = ub(r.b) || {};
    blocks.push({ ...h, entities: body.e ?? [] });
  }

  const layouts = [], byName = new Map();
  for (const [key, r] of sorted(snap.layouts)) {
    const L = { ...(r.h || {}), name: r.h?.name ?? key, entities: [] };
    if (r.v !== undefined) L.viewports = r.v;
    layouts.push(L); byName.set(key, L);
  }

  // nesneler alanlarına göre (sıra: k, uid)
  const model = [];
  for (const [uid, r] of sorted(snap.entities)) {
    const rec = { ...r, g: ub(r.g), ...(r.x ? { x: ub(r.x) } : {}) };
    const e = entityFromGroups(uid, rec);
    const sp = r.sp ?? MODEL_SPACE;
    if (sp === MODEL_SPACE) { model.push(e); continue; }
    let L = byName.get(sp);
    if (!L) { // pafta eşzamanlı silinmiş: nesne kaybolmasın, pafta yeniden kurulur ve raporlanır
      L = { name: sp, tab: layouts.reduce((a, l) => Math.max(a, (l.tab ?? 0) + 1), 1), entities: [], viewports: [] };
      layouts.push(L); byName.set(sp, L);
    }
    if (!snap.layouts?.[sp]) report.orphanEntities.push(uid);
    L.entities.push(e);
  }

  // oturum kimlikleri: idMap = 0..n-1 (model nesneleri), başvurular UID'den çevrilir
  const uidToId = new Map(model.map((e, i) => [e.uid, i]));
  const back = (r) => (r && uidToId.has(r.uid) ? { ...omit(r, 'uid'), id: uidToId.get(r.uid) } : null);
  const constraints = [];
  for (const [key, r] of sorted(snap.constraints)) {
    const c = { ...(r.v && typeof r.v === 'object' ? r.v : {}), ...(r.c || {}) };
    const a = back(c.a), b = c.b ? back(c.b) : undefined, mm = c.m ? back(c.m) : undefined;
    if (!a || b === null || mm === null) { report.droppedConstraints.push(key); continue; }
    constraints.push({ ...omit(c, 'a', 'b', 'm'), a, ...(b ? { b } : {}), ...(mm ? { m: mm } : {}) });
  }
  const groups = [];
  for (const [, r] of sorted(snap.groups)) {
    const ids = [];
    for (const u of r.m || []) { if (uidToId.has(u)) ids.push(uidToId.get(u)); else report.droppedMembers++; }
    groups.push({ ...(r.d || {}), ids });
  }

  const docExt = {};
  for (const [k, val] of Object.entries(local?.docExt || {})) if (!F.doc.has(k)) docExt[k] = val;
  const project = {};
  if (local) for (const [k, val] of Object.entries(local)) if (!VCAD_KEYS.includes(k) && !F.project.has(k) && val !== undefined) project[k] = val;
  for (const [key, r] of Object.entries(snap.ext || {})) {
    const d = ub(r?.v)?.d;
    if (d === undefined) continue;
    if (key.startsWith('doc:')) docExt[key.slice(4)] = d; else if (key.startsWith('prj:')) project[key.slice(4)] = d;
  }

  report.missingBlobs = [...missing];
  const vcad = {
    format: VCAD_FORMAT, version: VCAD_VERSION, uid: m.uid, units: m.units ?? 4, ltscale: m.ltscale ?? 1, header: m.header ?? {},
    layers,
    ltypes: sorted(snap.ltypes).map(([key, r]) => ({ key, def: r.d })),
    textStyles: sorted(snap.styles).map(([, r]) => r.d),
    psltscale: m.psltscale === 0 ? 0 : 1,
    blocks, entities: model, constraints, idMap: model.map((_, i) => i), groups, layouts, docExt, ...project,
  };
  return { vcad, report };
}

// ------------------------------------------------------------------ anlık görüntü ↔ CRDT

// Bu süreçte doğrulanmış blob baytları (Yjs aynı Uint8Array nesnesini döndürür: her yazımda yeniden özet hesaplanmaz)
const verifiedBlobs = new WeakSet();
const sameBytes = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

// Eski alan değerindeki OKUNAMAYAN (eksik/bozuk) blob başvurusu yeni değerde yoksa korunur: blobu okuyamayan eş o özelliği
// hiç görmemiştir, geri yazması veriyi herkes için silmemeli. Yeni değer özelliği açıkça verirse o kazanır.
function keepUnreadable(oldV, newV, ok) {
  if (oldV == null || typeof oldV !== 'object' || Array.isArray(oldV) || oldV instanceof Uint8Array) return newV;
  const obj = newV != null && typeof newV === 'object' && !Array.isArray(newV);
  let out = null;
  for (const [p, ref] of Object.entries(oldV)) {
    if (!isBlobRef(ref) || (obj && Object.hasOwn(newV, p)) || ok(ref[BLOB_REF])) continue;
    (out ||= obj ? { ...newV } : {})[p] = ref;
  }
  return out || newV;
}

/**
 * Anlık görüntüyü CRDT belgesine yazar (fark yazımı: yalnız değişen alanlar; görüntüde olmayan kayıtlar silinir).
 * Tek işlem → tek güncelleme. Bloblar yalnız eklenir (çöp toplama yok, bkz. blobs.js); anahtarı tutmayan (kurcalanmış)
 * blob doğru baytlarla yeniden yazılır. owned: snap yeni üretilmiş ve çağırana artık ait değil (vcadToSnapshot çıktısı):
 * değerler kopyalanmadan CRDT'ye konur. fields: yerelde kayıtlı eklenti alanları — kaydı olmayan alanın verisine
 * dokunulmaz (ext 'doc:'/'prj:' kaydı silinmez, nesnenin 'f:' alanı düşürülmez; plan §6 K-C7 farklı eklenti kümeleri).
 * @returns {{put: number, patched: number, removed: number, repairedBlobs: number}}
 */
export function writeSnapshot(A, doc, snap, { origin = 'local', owned = false, fields = [] } = {}) {
  const st = { put: 0, patched: 0, removed: 0, repairedBlobs: 0 };
  const F = fieldSets(fields);
  const extOwned = (key) => (key.startsWith('doc:') ? F.doc.has(key.slice(4)) : key.startsWith('prj:') ? F.project.has(key.slice(4)) : false);
  // 'f:' alanı yerelde kayıtlı değilse (başka eşin eklentisi) korunur; geçersiz ad (ör. 'f:vertices') korunmaz
  const keepEntityField = (f) => f.startsWith('f:') && !F.entity.has(f.slice(2)) && validEntityFieldKey(f.slice(2));
  A.transact(doc, () => {
    const meta = A.root(doc, 'meta');
    A.setField(meta, 'schema', MODEL_SCHEMA);
    for (const [f, v] of Object.entries(snap.meta || {})) if (v !== undefined) A.setField(meta, f, v);
    // bloblar önce: onarılan blob aşağıda okunabilir sayılır
    const bc = A.root(doc, 'blobs');
    for (const [key, bytes] of Object.entries(snap.blobs || {})) {
      const cur = A.getBinary(bc, key);
      if (cur && (verifiedBlobs.has(cur) || sameBytes(cur, bytes))) { verifiedBlobs.add(cur); continue; }
      if (cur || A.has(bc, key)) st.repairedBlobs++;
      A.putBinary(bc, key, bytes);
    }
    const blobOk = (key) => {
      const b = A.getBinary(bc, key);
      if (!b) return false;
      if (verifiedBlobs.has(b)) return true;
      const ok = 'sha256-' + sha256Hex(b) === key;
      if (ok) verifiedBlobs.add(b);
      return ok;
    };
    const resolve = (f, oldV, newV) => keepUnreadable(oldV, newV, blobOk);
    for (const c of COLLECTIONS) {
      const coll = A.root(doc, c), want = snap[c] || {};
      for (const key of A.keys(coll)) if (!Object.hasOwn(want, key) && (c !== 'ext' || extOwned(key))) { A.remove(coll, key); st.removed++; }
      const keep = c === 'entities' ? keepEntityField : undefined;
      for (const [key, rec] of Object.entries(want)) {
        if (!A.record(coll, key)) { A.putRecord(coll, key, rec, { owned }); st.put++; continue; }
        if (A.patchRecord(coll, key, rec, { owned, keep, resolve })) st.patched++;
      }
    }
  }, origin);
  return st;
}

/** CRDT belgesinden anlık görüntü (değerler kopyalanır: dönen nesne CRDT'den bağımsızdır) */
export function readSnapshot(A, doc) {
  const meta = A.fields(A.root(doc, 'meta'));
  const snap = { schema: meta.schema ?? MODEL_SCHEMA, meta: jsonClone(omit(meta, 'schema')), blobs: {} };
  if (snap.schema > MODEL_SCHEMA) throw new Error(t('Ortak çalışma: model sürümü {v} bu sürümden yeni', { v: snap.schema }));
  for (const c of COLLECTIONS) {
    const coll = A.root(doc, c), out = {};
    for (const key of A.keys(coll)) { const r = A.record(coll, key); if (r) out[key] = jsonClone(A.fields(r)); }
    snap[c] = out;
  }
  const bc = A.root(doc, 'blobs');
  for (const key of A.keys(bc)) { const b = A.getBinary(bc, key); if (b) snap.blobs[key] = b; }
  return snap;
}

/**
 * CRDT'deki sıra anahtarları: {koleksiyon: Map(anahtar → k)} ve entityFields: Map(uid → Set(alan)) — nesnede 'f:' olarak
 * duran geçerli eklenti alanları (vcadToSnapshot opts.prev için)
 */
export function orderKeysOf(A, doc) {
  const out = { entityFields: new Map() };
  for (const c of COLLECTIONS) {
    const coll = A.root(doc, c), m = new Map();
    for (const key of A.keys(coll)) {
      const r = A.record(coll, key);
      if (!r) continue;
      const k = A.getField(r, 'k');
      if (k != null) m.set(key, k);
      if (c === 'entities') {
        let fs = null;
        for (const f of A.fieldNames(r)) if (f.startsWith('f:') && validEntityFieldKey(f.slice(2))) (fs ||= new Set()).add(f.slice(2));
        if (fs) out.entityFields.set(key, fs);
      }
    }
    out[c] = m;
  }
  return out;
}

/** Kısayol: vcad → CRDT (fark yazımı; mevcut sıra anahtarları korunur). Dönen snap SALT OKUNUR (değerleri CRDT ile paylaşılır). */
export function vcadToCrdt(A, doc, vcad, opts = {}) {
  const snap = vcadToSnapshot(vcad, { prev: orderKeysOf(A, doc), ...opts });
  return { snap, stats: writeSnapshot(A, doc, snap, { ...opts, owned: true }) };
}

/** Kısayol: CRDT → vcad. opts.local: yerel (senkronize edilmeyen) veri */
export function crdtToVcad(A, doc, opts = {}) { return snapshotToVcad(readSnapshot(A, doc), opts); }

/** Anlık görüntüde başvurulan bloblar */
export function referencedBlobs(snap) {
  const s = new Set();
  for (const r of Object.values(snap.entities || {})) { blobRefsOf(r.g, s); blobRefsOf(r.x, s); }
  for (const r of Object.values(snap.blocks || {})) blobRefsOf(r.b, s);
  for (const r of Object.values(snap.ext || {})) blobRefsOf(r.v, s);
  return s;
}

/** Başvurusu kalmamış blob anahtarları (yalnız listeler; silmek yalnız tek kullanıcılı sıkıştırmada güvenli) */
export function unreferencedBlobs(snap) {
  const used = referencedBlobs(snap);
  return Object.keys(snap.blobs || {}).filter((k) => !used.has(k));
}

/**
 * Karşılaştırma biçimi: oturum kimlikleri UID'ye çevrilir, yerel alanlar düşer, JSON normalleşir. İki vcad bu biçimde
 * eşitse CadDocument içeriği (UID, katman, blok, kısıt, grup, sıra) aynıdır.
 */
export function canonicalVcad(vcad) {
  const v = jsonClone(vcad);
  for (const k of LOCAL_KEYS) delete v[k];
  const idToUid = new Map((v.idMap || []).map((id, i) => [id, v.entities?.[i]?.uid]));
  const ref = (r) => (r ? { ...omit(r, 'id'), uid: idToUid.get(r.id) ?? null } : r);
  v.constraints = (v.constraints || []).map((c) => ({ ...c, a: ref(c.a), ...(c.b ? { b: ref(c.b) } : {}), ...(c.m ? { m: ref(c.m) } : {}) }));
  v.groups = (v.groups || []).map((g) => ({ ...g, ids: (g.ids || []).map((id) => idToUid.get(id) ?? null) }));
  delete v.idMap;
  return v;
}
