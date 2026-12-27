// Yerel adlandırılmış sürümler (SURUM / GECMIS) — saf mantık, DOM yok. Kayıt ve arayüz: src/ext/journal.js.
//
// Sürüm = belgenin .vcad v2 anlık görüntüsü (document.toNative), JSON → gzip, depo (histstore.js) "versions" deposunda:
//   "m/<id>" → üst veri {id, docKey, name, desc, user, t, fileName, count, layers, blocks, enc, bytes, raw, journalSeq}
//   "d/<id>" → {enc, data}
// Liste yalnız üst verileri okur (büyük veri her listede açılmaz).
//
// Geri yükleme YIKICI DEĞİLDİR: anlık görüntü ile geçerli belge UID'lere göre karşılaştırılır (diffToOps) ve fark
// İşlem API'si ile TEK geri alma adımı olarak uygulanır (U / Ctrl+Z ile geri dönülür). Onshape "microversion" ve
// Automerge "view(heads)" fikirlerinin yerel, tek kullanıcılı karşılığı (kod alınmadı).
import { encodeText, decodeText, safeJson, storedBytes } from './histstore.js';
import { migrateVcad } from './vcad-migrate.js';
import { validUid } from './uid.js';
import { t } from './i18n.js';
import { DXF_LACKS } from './docdata.js';

export const VERSION_FORMAT = 'voltcad-version';
const same = (a, b) => a === b || (a != null && b != null && safeJson(a) === safeJson(b));

/** Yeni sürüm kimliği: zaman (base36) + rastgele — artan sıralanır */
export function newVersionId(t = Date.now()) {
  return t.toString(36).padStart(9, '0') + Math.floor(Math.random() * 36 ** 5).toString(36).padStart(5, '0');
}

/** Sürüm adı doğrulama (1–120 karakter, denetim karakteri yok); geçersizse Error */
export function checkVersionName(name) {
  const s = String(name ?? '').trim();
  if (!s) throw new Error(t('Sürüm adı boş olamaz'));
  if (s.length > 120) throw new Error(t('Sürüm adı en çok 120 karakter olabilir'));
  if (/[\u0000-\u001f]/.test(s)) throw new Error(t('Sürüm adında denetim karakteri olamaz'));
  return s;
}

/** Varsayılan ad: "Sürüm N" (mevcut adlarla çakışmayan en küçük N) */
export function defaultVersionName(metas = []) {
  const taken = new Set(metas.map((m) => m.name));
  let n = metas.length + 1;
  while (taken.has(t('Sürüm {n}', { n }))) n++;
  return t('Sürüm {n}', { n });
}

/**
 * Anlık görüntüyü kaydeder. native: document.toNative(...) çıktısı (docKey yoksa native.uid kullanılır).
 * meta: {name, desc, user, fileName, docKey, journalSeq, now, compress, approved: onaylayanın adı (boşsa onaysız)}
 * Dönüş: üst veri
 */
export async function saveVersion(store, native, meta = {}) {
  if (!native || native.format !== 'voltcad') throw new Error(t('Geçersiz anlık görüntü (VoltCAD belgesi değil)'));
  const name = checkVersionName(meta.name);
  const now = meta.now ?? Date.now();
  const id = newVersionId(now);
  const json = safeJson(native);
  const rec = await encodeText(json, { compress: meta.compress !== false });
  const m = {
    id, docKey: meta.docKey || native.uid || '', name, desc: String(meta.desc ?? '').slice(0, 2000), user: meta.user || '', t: now,
    fileName: meta.fileName || '', count: (native.entities || []).length, layers: (native.layers || []).length,
    blocks: (native.blocks || []).length, layouts: (native.layouts || []).length,
    enc: rec.enc, bytes: storedBytes(rec), raw: json.length, journalSeq: meta.journalSeq ?? null,
    ...(meta.approved ? { approved: { by: String(meta.approved).slice(0, 120), t: now } } : {}),
  };
  await store.put('versions', 'd/' + id, { enc: rec.enc, data: rec.data });
  await store.put('versions', 'm/' + id, m);
  return m;
}

/** Sürüm listesi (yeniden eskiye). docKey verilirse yalnız o belgenin sürümleri */
export async function listVersions(store, docKey = null) {
  const recs = await store.list('versions', 'm/');
  const out = recs.map((r) => r.value).filter((m) => m && (!docKey || m.docKey === docKey));
  return out.sort((a, b) => b.t - a.t || (b.id < a.id ? -1 : 1));
}

/** Dosya adının karşılaştırma anahtarı (klasör ve büyük/küçük harf yok sayılır) */
const fileKey = (f) => String(f ?? '').split(/[\\/]/).pop().toLocaleLowerCase('tr');

/**
 * Belgenin sürümleri: docKey eşleşenler + aynı dosya adlı olanlar (sameFile: true).
 * Gerekçe: DWG ve VoltCAD UID kaydı olmayan DXF her açılışta yeni doc.uid alır (uiddxf.js applyDxfUids),
 * bu yüzden aynı dosyanın önceki oturumdaki sürümleri ancak dosya adıyla bulunabilir.
 */
export async function listVersionsFor(store, docKey, fileName = '') {
  const all = await listVersions(store, null);
  const fk = fileKey(fileName);
  return all.filter((m) => m.docKey === docKey || (fk && fileKey(m.fileName) === fk));
}

/** Sürüm başka bir belge anahtarına ait ama aynı dosya adını taşıyor mu */
export const sameFileOtherKey = (meta, docKey, fileName) => !!meta && meta.docKey !== docKey && !!fileKey(fileName) && fileKey(meta.fileName) === fileKey(fileName);

export async function getVersionMeta(store, id) { return store.get('versions', 'm/' + id); }

/** Sürümün belgesini (göç edilmiş .vcad nesnesi) yükler */
export async function loadVersion(store, id) {
  const rec = await store.get('versions', 'd/' + id);
  if (!rec) throw new Error(t('Sürüm verisi bulunamadı (silinmiş olabilir)'));
  const o = JSON.parse(await decodeText(rec));
  if (o?.format !== 'voltcad') throw new Error(t('Sürüm verisi bozuk'));
  return migrateVcad(o);
}

/** Onaylı sürüm silinmez ve adı değişmez: önce onayı açıkça kaldırılır (setApproval) */
function guardApproved(m) {
  if (m?.approved) throw new Error(t('"{name}" onaylı sürüm: silinemez, adı değiştirilemez. Önce Geçmiş paletinde "Onayı kaldır" düğmesine basın.', { name: m.name }));
}
/** Sürümü onaylar (by: onaylayan) ya da onayını kaldırır (by: null) */
export async function setApproval(store, id, by, now = Date.now()) {
  const m = await getVersionMeta(store, id);
  if (!m) throw new Error(t('Sürüm bulunamadı'));
  const s = String(by ?? '').trim();
  if (by != null && !s) throw new Error(t('Onaylayanın adı boş olamaz'));
  if (s) m.approved = { by: s.slice(0, 120), t: now }; else delete m.approved;
  await store.put('versions', 'm/' + id, m);
  return m;
}
/** Dışa aktarılan .vcad'in taşıdığı sürüm bilgisi (docExt.version) */
export const versionStamp = (m) => ({ id: m.id, name: m.name, desc: m.desc || '', user: m.user || '', t: m.t, fileName: m.fileName || '', approved: m.approved || null });
/** Ad kullanılıyorsa "ad (2)", "ad (3)"… */
export function freeVersionName(metas, name) {
  const low = (s) => String(s).toLocaleLowerCase('tr'), taken = new Set(metas.map((m) => low(m.name)));
  let out = name;
  for (let i = 2; taken.has(low(out)); i++) out = `${name} (${i})`;
  return out;
}

export async function deleteVersion(store, id) {
  guardApproved(await getVersionMeta(store, id));
  await store.del('versions', 'd/' + id);
  await store.del('versions', 'm/' + id);
}

export async function renameVersion(store, id, name, desc) {
  const m = await getVersionMeta(store, id);
  if (!m) throw new Error(t('Sürüm bulunamadı'));
  guardApproved(m);
  m.name = checkVersionName(name);
  if (desc != null) m.desc = String(desc).slice(0, 2000);
  await store.put('versions', 'm/' + id, m);
  return m;
}

/** Belgeye ait onaysız sürümleri siler; silinen sayısı */
export async function clearVersions(store, docKey) {
  const list = (await listVersions(store, docKey)).filter((m) => !m.approved);
  for (const m of list) await deleteVersion(store, m.id);
  return list.length;
}

// ---------------------------------------------------------------- fark ve geri yükleme
const stripName = (o) => { const { name, ...rest } = o || {}; void name; return rest; };
const vcadLayer = (L) => ({ off: false, frozen: false, locked: false, ...L });

/**
 * Geçerli belgeyi (model alanı) anlık görüntüye döndüren İşlem API işlemleri.
 * Kapsam: model alanı nesneleri (UID eşlemesi), katmanlar, bloklar, LTSCALE / INSUNITS / PSLTSCALE, çizim sırası.
 * Kapsam dışı (bilgi olarak döner): paftalar, kısıtlamalar, gruplar, çizgi tipi / yazı stili tanımları, pano projesi.
 * Dönüş: {ops, stats: {add, mod, del, layers, blocks, vars, order}}
 */
export function diffToOps(doc, native) {
  const snap = native?.format === 'voltcad' ? native : null;
  if (!snap) throw new Error(t('Geçersiz anlık görüntü'));
  const ops = [];
  const stats = { add: 0, mod: 0, del: 0, layers: 0, blocks: 0, vars: 0, order: false };
  // katmanlar (önce: nesneler bu katmanlara eklenecek)
  const snapLayers = new Map((snap.layers || []).filter((L) => L?.name).map((L) => [L.name, vcadLayer(L)]));
  for (const [name, L] of snapLayers) {
    const cur = doc.layers.get(name);
    if (!cur || !same(vcadLayer(cur), L)) { ops.push({ op: 'layer', name, props: stripName(L), replace: true }); stats.layers++; }
  }
  // bloklar (eksik / farklı olanlar; fazlalar zararsızdır, silinmez)
  for (const b of snap.blocks || []) {
    if (!b?.name || /^\*(model|paper)_space/i.test(b.name)) continue;
    const cur = doc.blocks.get(b.name);
    if (!cur || !same(cur, b)) { ops.push({ op: 'block', name: b.name, def: b }); stats.blocks++; }
  }
  // değişkenler
  const want = { LTSCALE: snap.ltscale || 1, INSUNITS: snap.units ?? 4, PSLTSCALE: snap.psltscale === 0 ? 0 : 1 };
  const have = { LTSCALE: doc.ltscale ?? 1, INSUNITS: doc.units ?? 4, PSLTSCALE: doc.psltscale === 0 ? 0 : 1 };
  for (const k of Object.keys(want)) if (want[k] !== have[k]) { ops.push({ op: 'setvar', name: k, value: want[k] }); stats.vars++; }
  // nesneler
  const snapEnts = (snap.entities || []).filter((e) => e && validUid(e.uid));
  const snapByUid = new Map(snapEnts.map((e) => [e.uid, e]));
  const curUids = [];
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!e?.uid) continue;
    curUids.push(e.uid);
    const s = snapByUid.get(e.uid);
    if (!s) { ops.push({ op: 'del', uid: e.uid }); stats.del++; }
    else if (!same(e, s)) { ops.push({ op: 'mod', uid: e.uid, entity: s }); stats.mod++; }
  }
  const curSet = new Set(curUids);
  for (const s of snapEnts) if (!curSet.has(s.uid)) { ops.push({ op: 'add', entity: s }); stats.add++; }
  // fazla katmanlar: boş kalırsa silinir (soft: kullanımdaysa atlanır)
  for (const name of doc.layers.keys()) if (name !== '0' && !snapLayers.has(name)) ops.push({ op: 'layer', name, delete: true, soft: true });
  // çizim sırası: uygulama sonrası sıra anlık görüntüden farklıysa
  const after = [...curUids.filter((u) => snapByUid.has(u)), ...snapEnts.filter((s) => !curSet.has(s.uid)).map((s) => s.uid)];
  const target = snapEnts.map((s) => s.uid);
  if (!same(after, target)) { ops.push({ op: 'order', uids: target, soft: true }); stats.order = true; }
  return { ops, stats };
}

/** Anlık görüntü ile belge arasındaki farkın UID kümeleri (önizleme vurgusu için) */
export function diffSets(doc, native) {
  const snapByUid = new Map((native?.entities || []).filter((e) => e?.uid).map((e) => [e.uid, e]));
  const added = new Set(), changed = new Set(), removed = new Set(snapByUid.keys());
  for (const it of doc.items.values()) {
    const e = it.e; if (!e?.uid) continue;
    const s = snapByUid.get(e.uid);
    if (!s) added.add(e.uid); // sürümden sonra eklenmiş
    else { removed.delete(e.uid); if (!same(e, s)) changed.add(e.uid); }
  }
  return { added, changed, removed }; // removed: sürümde olup şimdi olmayanlar
}

const filled = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v != null && v !== '').sort(([a], [b]) => (a < b ? -1 : 1)));
/** Pano projesi farklı mı: panolar, kaynak, proje bilgileri ve iki yanda da bulunan eklenti ayarları (yeni ayar bölümü ilk kullanımda kendiliğinden doğar) */
function projectDiffers(a, b) {
  const A = a || {}, B = b || {}, ext = B.ext || {};
  return !same(A.list || [], B.list || []) || !same(A.source ?? null, B.source ?? null) || !same(filled(A.meta), filled(B.meta))
    || Object.entries(A.ext || {}).some(([k, v]) => ext[k] !== undefined && !same(v, ext[k]));
}

/**
 * Kapsam dışı kalan, sürümle farklı bölümler (kullanıcıya bilgi). cur: geçerli çizimin anlık görüntüsü (toNative) — verilirse içerik
 * karşılaştırılır ve pano projesi, tanımlar, çizimle saklanan veriler de bildirilir; verilmezse yalnız varlığa bakılır.
 */
export function outOfScope(doc, native, cur = null) {
  const out = [];
  const list = (o, k) => (Array.isArray(o[k]) ? o[k] : []);
  const differs = (k, has) => (cur ? !same(list(native, k), list(cur, k)) : list(native, k).length || has);
  if (differs('layouts', doc.layouts?.length)) out.push(t('paftalar'));
  if (differs('constraints', doc.constraints?.length)) out.push(t('kısıtlamalar'));
  if (differs('groups', doc.groups?.size)) out.push(t('gruplar'));
  if (!cur) return out;
  if (projectDiffers(native.panels, cur.panels)) out.push(t('pano projesi (cetveller, devreler, hesap ayarları)'));
  if (differs('ltypes')) out.push(t('çizgi tipi tanımları'));
  if (differs('textStyles')) out.push(t('yazı stili tanımları'));
  const a = native.docExt || {}, b = cur.docExt || {};
  for (const [k, c] of Object.entries(DXF_LACKS)) if (!c.set && !same(a[k] ?? null, b[k] ?? null)) out.push(t(c.label));
  if (!same(a.refdes ?? null, b.refdes ?? null)) out.push(t('sayfa ve referans kayıtları'));
  return out;
}
