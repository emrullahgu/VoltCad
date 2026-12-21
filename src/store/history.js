// Eklenti mağazası kurulum geçmişi — saf mantık (DOM, ağ ve depolama yok). Ayrıntı: docs/features/eklenti-magazasi.md
// "Mağaza istemcisi" bölümü. İstemci: src/store/client.js.
//
// Mağazadan kurulan eklentilerin kaydı ve geri alma planı. Durum düz, JSON'a yazılabilir bir nesnedir; bütün işlevler
// girdiyi DEĞİŞTİRMEZ, yeni durum döndürür (çağıran tek yazımla saklar):
//   { schema: 'voltcad.store-history/1',
//     installed: { [id]: kayıt },          — şu an kurulu sürüm
//     previous:  { [id]: [kayıt, …] },     — geri alınabilecek önceki sürümler (yeniden eskiye, en çok HISTORY_LIMITS.previous)
//     log:       [{at, action, id, from, to}] — yerel işlem günlüğü (en çok HISTORY_LIMITS.log; içerik YOK, yalnız sürüm)
//   }
// kayıt: { id, version, apiVersion, publisher, signerKeyId, signerPublicKey, permissions[], network[], sha256, size,
//          packageHash?, url, catalogVersion, installedAt }
// Paket baytları burada TUTULMAZ; çağıran sha256 ile ayrı bir depoda saklar (geri alma yerel kopyadan yapılır).
//
// Geri alma kuralları (plan §3.6 store-client-core):
//   * iptal edilmiş sürüme (kimlik@sürüm) ya da iptal edilmiş anahtarla imzalı sürüme dönülmez (revocationStatus);
//   * izin farkı (permissionDiff) ve yayımcı değişikliği kurulumdaki gibi ayrı onay ister.
import { revocationStatus } from './trust.js';
import { PERMISSION_NAMES, PERMISSIONS } from '../plugin-host.js';
import * as semver from './semver.js';
import { t } from '../i18n.js';

export const HISTORY_SCHEMA = 'voltcad.store-history/1';
export const HISTORY_LIMITS = Object.freeze({ previous: 5, log: 200, plugins: 1000 });
export const HISTORY_ACTIONS = Object.freeze(['install', 'update', 'downgrade', 'rollback', 'remove']);

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const HEX64_RE = /^[0-9a-f]{64}$/;
const issue = (code, path, message) => Object.freeze({ code, path, message });
const strList = (v) => (Array.isArray(v) ? [...new Set(v.filter((x) => typeof x === 'string'))] : []);

/** Boş geçmiş */
export function emptyHistory() {
  return { schema: HISTORY_SCHEMA, installed: {}, previous: {}, log: [] };
}

/**
 * Kaydı normalleştir (depodan okunan bozuk / eski veri sessizce düşer). Geçersizse null.
 * Zorunlu: id, version (SemVer), sha256 (64 onaltılık), publisher.
 */
export function normRecord(r) {
  if (!isObj(r)) return null;
  if (typeof r.id !== 'string' || !r.id || r.id.length > 64) return null;
  if (typeof r.version !== 'string' || !semver.valid(r.version)) return null;
  if (typeof r.sha256 !== 'string' || !HEX64_RE.test(r.sha256)) return null;
  if (typeof r.publisher !== 'string' || !r.publisher) return null;
  const perms = strList(r.permissions).filter((p) => PERMISSION_NAMES.includes(p));
  const out = {
    id: r.id, version: r.version,
    apiVersion: Number.isSafeInteger(r.apiVersion) ? r.apiVersion : 1,
    publisher: r.publisher,
    signerKeyId: typeof r.signerKeyId === 'string' && HEX64_RE.test(r.signerKeyId) ? r.signerKeyId : null,
    signerPublicKey: typeof r.signerPublicKey === 'string' ? r.signerPublicKey : null,
    permissions: PERMISSION_NAMES.filter((p) => perms.includes(p)),
    network: strList(r.network).sort(),
    sha256: r.sha256,
    size: Number.isSafeInteger(r.size) && r.size >= 0 ? r.size : 0,
    url: typeof r.url === 'string' ? r.url : '',
    catalogVersion: Number.isSafeInteger(r.catalogVersion) ? r.catalogVersion : 0,
    installedAt: Number.isFinite(r.installedAt) ? r.installedAt : 0,
  };
  if (typeof r.packageHash === 'string' && HEX64_RE.test(r.packageHash)) out.packageHash = r.packageHash;
  return out;
}

/** Depodan okunan geçmişi normalleştir (bilinmeyen biçim → boş geçmiş) */
export function normHistory(raw) {
  const h = emptyHistory();
  if (!isObj(raw) || raw.schema !== HISTORY_SCHEMA) return h;
  let n = 0;
  for (const [id, r] of Object.entries(isObj(raw.installed) ? raw.installed : {})) {
    const rec = normRecord(r);
    if (rec && rec.id === id && n++ < HISTORY_LIMITS.plugins) h.installed[id] = rec;
  }
  for (const [id, list] of Object.entries(isObj(raw.previous) ? raw.previous : {})) {
    const recs = (Array.isArray(list) ? list : []).map(normRecord).filter((r) => r && r.id === id).slice(0, HISTORY_LIMITS.previous);
    if (recs.length) h.previous[id] = recs;
  }
  if (Array.isArray(raw.log)) {
    h.log = raw.log.filter((e) => isObj(e) && HISTORY_ACTIONS.includes(e.action) && typeof e.id === 'string')
      .slice(-HISTORY_LIMITS.log)
      .map((e) => ({ at: Number.isFinite(e.at) ? e.at : 0, action: e.action, id: e.id, from: typeof e.from === 'string' ? e.from : null, to: typeof e.to === 'string' ? e.to : null }));
  }
  return h;
}

const clone = (h) => ({ schema: HISTORY_SCHEMA, installed: { ...h.installed }, previous: { ...h.previous }, log: h.log.slice() });
const pushLog = (h, entry) => { h.log.push(entry); if (h.log.length > HISTORY_LIMITS.log) h.log.splice(0, h.log.length - HISTORY_LIMITS.log); };
const sameBuild = (a, b) => a.version === b.version && a.sha256 === b.sha256;

/** Kurulu kayıt ya da null */
export const installedRecord = (h, id) => h?.installed?.[id] || null;
/** Geri alınabilecek önceki sürümler (yeniden eskiye) */
export const previousVersions = (h, id) => (h?.previous?.[id] || []).slice();

/**
 * Kurulum / güncelleme kaydı. Önceki kurulu sürüm (varsa ve farklıysa) önceki sürümler listesinin başına geçer.
 * action: 'install' | 'update' | 'downgrade' (verilmezse sürüm karşılaştırmasından çıkarılır). Dönüş: yeni geçmiş.
 */
export function recordInstall(h, record, { now = Date.now(), action = null } = {}) {
  const rec = normRecord({ ...record, installedAt: record?.installedAt || now });
  if (!rec) throw new TypeError(t('Geçersiz kurulum kaydı'));
  const out = clone(normHistory(h));
  const cur = out.installed[rec.id] || null;
  let prev = (out.previous[rec.id] || []).filter((r) => !sameBuild(r, rec));
  if (cur && !sameBuild(cur, rec)) prev = [cur, ...prev.filter((r) => !sameBuild(r, cur))];
  out.previous[rec.id] = prev.slice(0, HISTORY_LIMITS.previous);
  if (!out.previous[rec.id].length) delete out.previous[rec.id];
  out.installed[rec.id] = rec;
  const act = action || (!cur ? 'install' : semver.lt(rec.version, cur.version) ? 'downgrade' : 'update');
  pushLog(out, { at: now, action: act, id: rec.id, from: cur ? cur.version : null, to: rec.version });
  return out;
}

/**
 * Geri alma kaydı: hedef (önceki sürümlerden biri) kurulu olur, şimdiki sürüm önceki sürümler listesinin başına geçer.
 * target: { version, sha256 } (planRollback sonucu). Dönüş: yeni geçmiş. Hedef listede yoksa TypeError.
 */
export function recordRollback(h, id, target, { now = Date.now() } = {}) {
  const out = clone(normHistory(h));
  const list = out.previous[id] || [];
  const tg = list.find((r) => r.version === target?.version && r.sha256 === target?.sha256);
  if (!tg) throw new TypeError(t('Geri alma hedefi geçmişte yok: {id}@{version}', { id, version: String(target?.version ?? '') }));
  const cur = out.installed[id] || null;
  let prev = list.filter((r) => r !== tg);
  if (cur) prev = [cur, ...prev.filter((r) => !sameBuild(r, cur))];
  out.previous[id] = prev.slice(0, HISTORY_LIMITS.previous);
  if (!out.previous[id].length) delete out.previous[id];
  out.installed[id] = { ...tg, installedAt: now };
  pushLog(out, { at: now, action: 'rollback', id, from: cur ? cur.version : null, to: tg.version });
  return out;
}

/** Kaldırma kaydı. keepHistory:false önceki sürümleri de siler. Dönüş: yeni geçmiş (kurulu değilse aynı içerik). */
export function recordRemove(h, id, { now = Date.now(), keepHistory = true } = {}) {
  const out = clone(normHistory(h));
  const cur = out.installed[id] || null;
  if (!cur && (keepHistory || !out.previous[id])) return out;
  delete out.installed[id];
  if (!keepHistory) delete out.previous[id];
  else if (cur) out.previous[id] = [cur, ...(out.previous[id] || []).filter((r) => !sameBuild(r, cur))].slice(0, HISTORY_LIMITS.previous);
  pushLog(out, { at: now, action: 'remove', id, from: cur ? cur.version : null, to: null });
  return out;
}

/** Geçmişin hâlâ başvurduğu paket özetleri (yerel paket deposu temizliği için) */
export function referencedPackages(h) {
  const s = new Set();
  for (const r of Object.values(h?.installed || {})) s.add(r.sha256);
  for (const list of Object.values(h?.previous || {})) for (const r of list) s.add(r.sha256);
  return s;
}

// ---------------------------------------------------------------- izin farkı

const HIGH_RISK = PERMISSION_NAMES.filter((p) => PERMISSIONS[p].risk === 'yüksek');

/**
 * İki sürüm arasındaki izin ve ağ kökeni farkı. from / to: { permissions?: [], network?: [] } (from null: ilk kurulum).
 * Dönüş: { added, removed, kept, networkAdded, networkRemoved, escalated, highRisk, readAndNetwork }
 *   escalated: yeni izin ya da yeni ağ kökeni var (ayrı onay gerekir);
 *   highRisk: eklenen yüksek riskli izinler (PERMISSIONS[].risk === 'yüksek');
 *   readAndNetwork: hedef sürüm hem çizimi okuyor hem ağa çıkıyor (plan §4: izinli kökene veri gönderebilir).
 */
export function permissionDiff(from, to) {
  const fp = new Set(strList(from?.permissions)), tp = new Set(strList(to?.permissions));
  const fnet = new Set(strList(from?.network)), tnet = new Set(strList(to?.network));
  const order = (arr) => PERMISSION_NAMES.filter((p) => arr.includes(p));
  const added = order([...tp].filter((p) => !fp.has(p)));
  const removed = order([...fp].filter((p) => !tp.has(p)));
  const kept = order([...tp].filter((p) => fp.has(p)));
  const networkAdded = [...tnet].filter((o) => !fnet.has(o)).sort();
  const networkRemoved = [...fnet].filter((o) => !tnet.has(o)).sort();
  return Object.freeze({
    added, removed, kept, networkAdded, networkRemoved,
    escalated: added.length > 0 || networkAdded.length > 0,
    highRisk: added.filter((p) => HIGH_RISK.includes(p)),
    readAndNetwork: tp.has('read-drawing') && tp.has('network'),
  });
}

// ---------------------------------------------------------------- geri alma planı

/**
 * Geri alma planı (ağ yok). revocations: { versions, keys } (store-trust mergeRevocations; son görülen iptaller).
 *   version: belirli bir önceki sürüm (verilmezse en yeni önceki sürüm).
 * İptal edilmiş sürüm ya da anahtar REDDEDİLİR (E_REVOKED); başka bir önceki sürüm varsa kullanıcı onu seçebilir.
 * Dönüş: { ok, errors, plugin, from (kurulu kayıt | null), target (kayıt | null), diff, publisherChanged, requires[], revoked }
 *   requires: 'permissions' (izin genişliyor), 'publisher' (yayımcı farklı) — kurulumdaki onay kurallarıyla aynı.
 */
export function planRollback(h, id, { revocations = null, version = null } = {}) {
  const errors = [];
  const from = installedRecord(h, id);
  const list = previousVersions(h, id);
  const base = { ok: false, errors, plugin: id, from, target: null, diff: null, publisherChanged: false, requires: [], revoked: null };
  if (!list.length) { errors.push(issue('E_NO_PREVIOUS', 'history', t('{id} için geri alınabilecek önceki sürüm yok', { id }))); return base; }
  const target = version == null ? list[0] : list.find((r) => r.version === version) || null;
  if (!target) { errors.push(issue('E_NOT_FOUND', 'version', t('{id}@{version} geçmişte yok', { id, version: String(version) }))); return base; }
  const revoked = revocationStatus(revocations, { id, version: target.version, signerKeyId: target.signerKeyId, signerPublicKey: target.signerPublicKey });
  if (revoked) {
    errors.push(issue('E_REVOKED', 'version', t('İptal edilmiş sürüme geri dönülemez: {reason}', { reason: revoked.reason })));
    return { ...base, target, revoked };
  }
  const diff = permissionDiff(from, target);
  const publisherChanged = !!from && from.publisher !== target.publisher;
  const requires = [];
  if (diff.escalated) requires.push('permissions');
  if (publisherChanged) requires.push('publisher');
  return { ok: true, errors, plugin: id, from, target, diff, publisherChanged, requires, revoked: null };
}
