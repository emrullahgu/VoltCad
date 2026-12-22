// Depo iş mantığı (HTTP'den bağımsız). Sunucu YALNIZ şifreli veri ve opak sarılmış anahtarlar saklar:
//   - proje içeriği: istemcide AES-256-GCM ile şifrelenmiş zarf (src/cloud/crypto.js)
//   - proje adı / not: encMeta (proje anahtarıyla şifreli)
//   - proje anahtarı (DEK): wrappedDek (klasör anahtarıyla sarılı) · klasör anahtarı: üye başına ECDH ile sarılı
//   - paylaşım: wrappedDek (bağlantı parçasındaki — sunucuya hiç gelmeyen — anahtarla sarılı), authHash = SHA-256(yetki dizgisi)
// Roller: owner > admin > editor > viewer. Kişisel klasörün tek üyesi sahibidir; ekip klasörü üyeleri aynı ekiptendir
// (belirteçteki team.id).
import { randomBytes } from 'node:crypto';
import { StorageError, fail, isId, isSubject, opaque, sha256Hex, safeEqualHex, fromB64u } from './util.js';
import { canWrite, DEFAULT_WRITE_PLANS } from './auth.js';

const GB = 1024 ** 3;
export const DEFAULT_LIMITS = Object.freeze({
  maxBlobBytes: 200 * 1024 * 1024, maxVersions: 50, maxShareDays: 90, maxFolders: 200, maxProjectsPerFolder: 5000,
  maxMembers: 200, maxSharesPerProject: 50,
});
// Plan başına depolama kotası (bayt). Kişisel klasörler kullanıcının, ekip klasörleri ekibin kotasından düşer.
export const DEFAULT_QUOTAS = Object.freeze({ default: 2 * GB, trial: 2 * GB, standard: 2 * GB, edu: 5 * GB, pro: 20 * GB, electrical: 20 * GB, team: 50 * GB });
export const ROLES = Object.freeze(['viewer', 'editor', 'admin', 'owner']);
const rank = (r) => ROLES.indexOf(r);

const notFound = () => new StorageError(404, 'NOT_FOUND', 'bulunamadı');
const forbidden = (m = 'yetki yok') => new StorageError(403, 'FORBIDDEN', m);

function validBundle(b) {
  if (!b || typeof b !== 'object' || b.v !== 1) fail(400, 'BAD_KEYS', 'anahtar demeti sürümü');
  const k = b.kdf;
  if (!k || k.alg !== 'PBKDF2-SHA512' || !Number.isInteger(k.iter) || k.iter < 100000 || k.iter > 10000000) fail(400, 'BAD_KEYS', 'kdf');
  return { v: 1, kdf: { alg: k.alg, iter: k.iter, salt: opaque(k.salt, 64) }, pub: opaque(b.pub, 512), encPriv: opaque(b.encPriv, 1024) };
}

export function createStorageService({ meta, blobs, limits = {}, quotas = {}, writePlans = DEFAULT_WRITE_PLANS, now = () => Date.now(), onAudit = null } = {}) {
  const L = { ...DEFAULT_LIMITS, ...limits };
  const Q = { ...DEFAULT_QUOTAS, ...quotas };
  const audit = (claims, action, id, extra = {}) => { try { onAudit?.({ at: new Date(now()).toISOString(), user: claims?.userId ?? null, action, id, ...extra }); } catch { /* yok say */ } };
  const S = () => meta.read();

  // ------------------------------------------------------------ yardımcılar
  function roleIn(folder, uid) { return folder && Object.hasOwn(folder.members, uid) ? folder.members[uid].role : null; }
  function needFolder(s, fid, uid, min) {
    const f = isId(fid) && Object.hasOwn(s.folders, fid) ? s.folders[fid] : null;
    const r = roleIn(f, uid);
    if (!f || !r) throw notFound();
    if (rank(r) < rank(min)) throw forbidden();
    return f;
  }
  function needProject(s, pid, uid, min) {
    const p = isId(pid) && Object.hasOwn(s.projects, pid) ? s.projects[pid] : null;
    if (!p || p.deleted) throw notFound();
    const f = needFolder(s, p.folderId, uid, 'viewer');
    if (rank(roleIn(f, uid)) < rank(min)) throw forbidden();
    return { p, f };
  }
  const accountOf = (f) => (f.kind === 'team' ? `t:${f.teamId}` : `u:${f.ownerId}`);
  function usage(s, account) {
    let n = 0;
    for (const p of Object.values(s.projects)) {
      if (p.deleted) continue;
      const f = s.folders[p.folderId];
      if (f && accountOf(f) === account) for (const v of p.versions) n += v.size;
    }
    return n;
  }
  const quotaFor = (claims, folder) => (folder.kind === 'team' ? Q.team : (Q[claims.plan] ?? Q.default));
  function needWrite(claims) { if (!canWrite(claims, writePlans)) throw new StorageError(402, 'PLAN_REQUIRED', 'bulut depoya kayıt için abonelik ya da deneme gerekli'); }
  function touchUser(s, claims) {
    const u = Object.hasOwn(s.users, claims.userId) ? s.users[claims.userId] : (s.users[claims.userId] = { keys: null, createdAt: now() });
    u.teamId = claims.teamId; u.plan = claims.plan; u.seenAt = now();
    return u;
  }
  const projectView = (p) => {
    const h = p.versions.at(-1);
    return { id: p.id, folderId: p.folderId, encMeta: p.encMeta, wrappedDek: p.wrappedDek, head: p.head, size: h ? h.size : 0, updatedAt: p.updatedAt, updatedBy: h ? h.by : null, createdBy: p.createdBy };
  };

  // ------------------------------------------------------------ oturum açılışı
  async function bootstrap(claims) {
    return meta.tx((s) => {
      const u = touchUser(s, claims);
      const folders = [], projects = [];
      for (const f of Object.values(s.folders)) {
        const me = Object.hasOwn(f.members, claims.userId) ? f.members[claims.userId] : null;
        if (!me) continue;
        folders.push({ id: f.id, kind: f.kind, teamId: f.teamId, ownerId: f.ownerId, encName: f.encName, role: me.role, wrappedKey: me.wrappedKey, keyEpoch: f.keyEpoch || 0,
          members: Object.entries(f.members).map(([userId, m]) => ({ userId, role: m.role })) });
      }
      const fids = new Set(folders.map((f) => f.id));
      for (const p of Object.values(s.projects)) if (!p.deleted && fids.has(p.folderId)) projects.push(projectView(p));
      const teamMembers = [];
      if (claims.teamId) for (const [userId, x] of Object.entries(s.users)) if (x.teamId === claims.teamId && x.keys) teamMembers.push({ userId, pub: x.keys.pub });
      const acct = `u:${claims.userId}`;
      return {
        user: { id: claims.userId, plan: claims.plan, canWrite: canWrite(claims, writePlans), teamId: claims.teamId, teamRole: claims.teamRole,
          used: usage(s, acct), quota: Q[claims.plan] ?? Q.default,
          ...(claims.teamId ? { teamUsed: usage(s, `t:${claims.teamId}`), teamQuota: Q.team } : {}) },
        keys: u.keys, folders, projects, teamMembers,
        limits: { maxBlobBytes: L.maxBlobBytes, maxVersions: L.maxVersions, maxShareDays: L.maxShareDays },
      };
    });
  }

  async function putKeys(claims, bundle, { replace = false } = {}) {
    const b = validBundle(bundle);
    return meta.tx((s) => {
      const u = touchUser(s, claims);
      if (u.keys && !replace) fail(409, 'KEYS_EXIST', 'anahtar demeti zaten var');
      // parola değişikliği: aynı anahtar çifti yeni parolayla yeniden şifrelenir; açık anahtar değişirse eski sarılmış
      // klasör anahtarları açılamaz hâle gelir → reddedilir
      if (u.keys && replace && u.keys.pub !== b.pub) fail(400, 'PUB_MISMATCH', 'açık anahtar değiştirilemez');
      u.keys = b;
      audit(claims, replace ? 'keys.replace' : 'keys.create', claims.userId);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------ klasörler
  async function createFolder(claims, body = {}) {
    needWrite(claims);
    return meta.tx((s) => {
      touchUser(s, claims);
      const { id, kind } = body;
      if (!isId(id) || Object.hasOwn(s.folders, id)) fail(400, 'BAD_ID', 'klasör kimliği geçersiz ya da kullanımda');
      if (kind !== 'personal' && kind !== 'team') fail(400, 'BAD_KIND', 'klasör türü');
      const encName = opaque(body.encName, 1024);
      const mine = Object.values(s.folders).filter((f) => f.ownerId === claims.userId).length;
      if (mine >= L.maxFolders) fail(429, 'LIMIT', 'klasör sınırı');
      const inMembers = body.members && typeof body.members === 'object' ? body.members : {};
      const keys = Object.keys(inMembers);
      if (!keys.includes(claims.userId)) fail(400, 'BAD_MEMBERS', 'oluşturan üye olmalı');
      if (keys.length > L.maxMembers) fail(429, 'LIMIT', 'üye sınırı');
      if (kind === 'personal' && keys.length !== 1) fail(400, 'BAD_MEMBERS', 'kişisel klasörün tek üyesi olur');
      if (kind === 'team' && !claims.teamId) throw forbidden('ekip klasörü için ekip aboneliği gerekli');
      const members = Object.create(null);
      for (const uid of keys) {
        if (!isSubject(uid)) fail(400, 'BAD_MEMBERS', 'üye kimliği');
        const m = inMembers[uid] || {};
        const role = uid === claims.userId ? 'owner' : m.role;
        if (!ROLES.includes(role) || (uid !== claims.userId && role === 'owner')) fail(400, 'BAD_ROLE', 'rol');
        if (uid !== claims.userId) {
          const x = Object.hasOwn(s.users, uid) ? s.users[uid] : null;
          if (!x || x.teamId !== claims.teamId || !x.keys) fail(400, 'NOT_IN_TEAM', 'üye aynı ekipte değil ya da anahtarı yok');
        }
        members[uid] = { role, wrappedKey: opaque(m.wrappedKey, 1024), addedAt: now(), addedBy: claims.userId };
      }
      s.folders[id] = { id, kind, teamId: kind === 'team' ? claims.teamId : null, ownerId: claims.userId, encName, members, keyEpoch: 0, createdAt: now() };
      audit(claims, 'folder.create', id, { kind });
      return { id };
    });
  }

  async function setMember(claims, fid, uid, body = {}) {
    needWrite(claims);
    return meta.tx((s) => {
      const f = needFolder(s, fid, claims.userId, 'admin');
      if (f.kind !== 'team') fail(400, 'NOT_TEAM', 'yalnız ekip klasörüne üye eklenir');
      if (!isSubject(uid)) fail(400, 'BAD_MEMBERS', 'üye kimliği');
      const x = Object.hasOwn(s.users, uid) ? s.users[uid] : null;
      if (!x || x.teamId !== f.teamId || !x.keys) fail(400, 'NOT_IN_TEAM', 'üye aynı ekipte değil ya da anahtarı yok');
      const cur = roleIn(f, uid);
      if (cur === 'owner') throw forbidden('sahibin rolü değiştirilemez');
      const role = body.role;
      if (!['viewer', 'editor', 'admin'].includes(role)) fail(400, 'BAD_ROLE', 'rol');
      if (role === 'admin' && roleIn(f, claims.userId) !== 'owner') throw forbidden('yönetici atamayı yalnız sahip yapar');
      if (!cur && Object.keys(f.members).length >= L.maxMembers) fail(429, 'LIMIT', 'üye sınırı');
      const wrappedKey = body.wrappedKey == null && cur ? f.members[uid].wrappedKey : opaque(body.wrappedKey, 1024);
      f.members[uid] = { role, wrappedKey, addedAt: cur ? f.members[uid].addedAt : now(), addedBy: claims.userId };
      audit(claims, 'folder.member.set', fid, { member: uid, role });
      return { ok: true };
    });
  }

  async function removeMember(claims, fid, uid) {
    return meta.tx((s) => {
      const self = uid === claims.userId;
      const f = needFolder(s, fid, claims.userId, self ? 'viewer' : 'admin');
      const cur = roleIn(f, uid);
      if (!cur) throw notFound();
      if (cur === 'owner') throw forbidden('sahip klasörden çıkarılamaz');
      if (!self && cur === 'admin' && roleIn(f, claims.userId) !== 'owner') throw forbidden();
      delete f.members[uid];
      // çıkarılan üye klasör anahtarını önceden görmüş olabilir: istemciler anahtar yenilemesi önerir (keyEpoch)
      f.keyEpoch = (f.keyEpoch || 0) + 1;
      audit(claims, 'folder.member.remove', fid, { member: uid });
      return { ok: true, keyEpoch: f.keyEpoch };
    });
  }

  async function patchFolder(claims, fid, body = {}) {
    needWrite(claims);
    return meta.tx((s) => { const f = needFolder(s, fid, claims.userId, 'admin'); f.encName = opaque(body.encName, 1024); audit(claims, 'folder.rename', fid); return { ok: true }; });
  }

  async function deleteFolder(claims, fid) {
    return meta.tx((s) => {
      const f = needFolder(s, fid, claims.userId, 'owner');
      if (Object.values(s.projects).some((p) => !p.deleted && p.folderId === f.id)) fail(409, 'NOT_EMPTY', 'klasör boş değil');
      delete s.folders[f.id];
      audit(claims, 'folder.delete', fid);
      return { ok: true };
    });
  }

  // ------------------------------------------------------------ projeler ve sürümler
  /** Yeni sürüm (proje yoksa baseRev 0 ile oluşturulur). Çakışma: head ≠ baseRev → 409 {head} */
  async function putVersion(claims, pid, head = {}, blob) {
    needWrite(claims);
    if (!isId(pid)) fail(400, 'BAD_ID', 'proje kimliği');
    if (!(blob instanceof Uint8Array) || blob.length === 0) fail(400, 'EMPTY', 'boş içerik');
    if (blob.length > L.maxBlobBytes) fail(413, 'TOO_LARGE', 'dosya çok büyük');
    const baseRev = Number(head.baseRev ?? -1);
    if (!Number.isInteger(baseRev) || baseRev < 0) fail(400, 'BAD_REV', 'baseRev');
    // ön doğrulama (blob yazılmadan önce; tx içinde yeniden denetlenir)
    precheckPut(S(), claims, pid, head, baseRev, blob.length);
    const key = `p/${pid}/${randomBytes(9).toString('base64url')}`;
    await blobs.put(key, blob);
    const sha256 = sha256Hex(blob);
    let drop = [];
    try {
      const out = await meta.tx((s) => {
        const { f, p: existing } = precheckPut(s, claims, pid, head, baseRev, blob.length);
        touchUser(s, claims);
        const p = existing || (s.projects[pid] = { id: pid, folderId: f.id, encMeta: null, wrappedDek: opaque(head.wrappedDek, 1024), head: 0, versions: [], createdBy: claims.userId, createdAt: now(), updatedAt: now() });
        if (head.encMeta != null) p.encMeta = opaque(head.encMeta, 4096);
        p.head += 1;
        p.versions.push({ rev: p.head, size: blob.length, sha256, key, createdAt: now(), by: claims.userId });
        p.updatedAt = now();
        drop = prune(s, p);
        audit(claims, existing ? 'project.push' : 'project.create', pid, { rev: p.head, size: blob.length });
        return { id: pid, rev: p.head, size: blob.length, sha256 };
      });
      for (const k of drop) { try { await blobs.del(k); } catch { /* yetim nesne; temizlik işi */ } }
      return out;
    } catch (e) {
      try { await blobs.del(key); } catch { /* yok say */ }
      throw e;
    }
  }
  function precheckPut(s, claims, pid, head, baseRev, size) {
    const existing = Object.hasOwn(s.projects, pid) ? s.projects[pid] : null;
    let f;
    if (!existing) {
      if (baseRev !== 0) throw notFound();
      f = needFolder(s, head.folderId, claims.userId, 'editor');
      opaque(head.encMeta, 4096); opaque(head.wrappedDek, 1024);
      if (Object.values(s.projects).filter((p) => !p.deleted && p.folderId === f.id).length >= L.maxProjectsPerFolder) fail(429, 'LIMIT', 'proje sınırı');
    } else {
      if (existing.deleted) fail(410, 'DELETED', 'proje silinmiş');
      f = needFolder(s, existing.folderId, claims.userId, 'editor');
      if (existing.head !== baseRev) throw Object.assign(new StorageError(409, 'CONFLICT', 'bulutta daha yeni bir sürüm var'), { extra: { head: existing.head } });
    }
    if (usage(s, accountOf(f)) + size > quotaFor(claims, f)) fail(507, 'QUOTA', 'depolama kotası doldu');
    return { f, p: existing };
  }
  function prune(s, p) {
    const pinned = new Set(Object.values(s.shares).filter((x) => x.projectId === p.id && x.rev != null && x.expiresAt > now()).map((x) => x.rev));
    const out = [];
    while (p.versions.length > L.maxVersions) {
      const i = p.versions.findIndex((v) => !pinned.has(v.rev) && v.rev !== p.head);
      if (i < 0) break;
      out.push(p.versions[i].key);
      p.versions.splice(i, 1);
    }
    return out;
  }

  async function listVersions(claims, pid) {
    const { p } = needProject(S(), pid, claims.userId, 'viewer');
    return { id: p.id, head: p.head, versions: p.versions.map((v) => ({ rev: v.rev, size: v.size, sha256: v.sha256, createdAt: v.createdAt, by: v.by })) };
  }

  async function getBlob(claims, pid, revIn = 'head') {
    const { p } = needProject(S(), pid, claims.userId, 'viewer');
    const rev = revIn === 'head' || revIn == null ? p.head : Number(revIn);
    const v = p.versions.find((x) => x.rev === rev);
    if (!v) throw notFound();
    const bytes = await blobs.get(v.key);
    if (!bytes) fail(500, 'BLOB_MISSING', 'nesne deposunda yok');
    return { bytes, rev: v.rev, sha256: v.sha256 };
  }

  async function patchProject(claims, pid, body = {}) {
    needWrite(claims);
    return meta.tx((s) => { const { p } = needProject(s, pid, claims.userId, 'editor'); p.encMeta = opaque(body.encMeta, 4096); p.updatedAt = now(); audit(claims, 'project.rename', pid); return { ok: true }; });
  }

  async function deleteProject(claims, pid) {
    let keys = [];
    const out = await meta.tx((s) => {
      const { p, f } = needProject(s, pid, claims.userId, 'viewer');
      const r = roleIn(f, claims.userId);
      if (!(rank(r) >= rank('admin') || (p.createdBy === claims.userId && rank(r) >= rank('editor')))) throw forbidden();
      keys = p.versions.map((v) => v.key);
      // kimlik yeniden kullanılmasın diye mezar taşı kalır (içerik ve anahtarlar silinir)
      s.projects[pid] = { id: pid, folderId: p.folderId, deleted: now(), versions: [], head: p.head };
      for (const [sid, x] of Object.entries(s.shares)) if (x.projectId === pid) delete s.shares[sid];
      audit(claims, 'project.delete', pid);
      return { ok: true };
    });
    for (const k of keys) { try { await blobs.del(k); } catch { /* yok say */ } }
    return out;
  }

  // ------------------------------------------------------------ paylaşım bağlantıları
  async function createShare(claims, pid, body = {}) {
    needWrite(claims);
    return meta.tx((s) => {
      const { p } = needProject(s, pid, claims.userId, 'editor');
      const { id } = body;
      if (!isId(id) || Object.hasOwn(s.shares, id)) fail(400, 'BAD_ID', 'paylaşım kimliği');
      const expiresAt = Number(body.expiresAt);
      if (!Number.isFinite(expiresAt) || expiresAt <= now() || expiresAt > now() + L.maxShareDays * 86400000) fail(400, 'BAD_EXPIRY', `süre en çok ${L.maxShareDays} gün olabilir`);
      if (typeof body.authHash !== 'string' || !/^[0-9a-f]{64}$/.test(body.authHash)) fail(400, 'BAD_AUTH', 'authHash');
      const rev = body.rev == null ? null : Number(body.rev);
      if (rev != null && !p.versions.some((v) => v.rev === rev)) fail(400, 'BAD_REV', 'sürüm yok');
      const maxDownloads = body.maxDownloads == null ? null : Number(body.maxDownloads);
      if (maxDownloads != null && (!Number.isInteger(maxDownloads) || maxDownloads < 1 || maxDownloads > 100000)) fail(400, 'BAD_LIMIT', 'maxDownloads');
      const active = Object.values(s.shares).filter((x) => x.projectId === pid && x.expiresAt > now()).length;
      if (active >= L.maxSharesPerProject) fail(429, 'LIMIT', 'paylaşım sınırı');
      s.shares[id] = { id, projectId: pid, rev, expiresAt, authHash: body.authHash, wrappedDek: opaque(body.wrappedDek, 1024), password: !!body.password,
        maxDownloads, downloads: 0, createdBy: claims.userId, createdAt: now() };
      audit(claims, 'share.create', id, { project: pid, rev, expiresAt });
      return { id, expiresAt, rev };
    });
  }

  async function listShares(claims, pid) {
    const s = S();
    needProject(s, pid, claims.userId, 'viewer');
    return { shares: Object.values(s.shares).filter((x) => x.projectId === pid).map((x) => ({ id: x.id, rev: x.rev, expiresAt: x.expiresAt, expired: x.expiresAt <= now(),
      password: x.password, maxDownloads: x.maxDownloads, downloads: x.downloads, createdBy: x.createdBy, createdAt: x.createdAt })) };
  }

  async function deleteShare(claims, sid) {
    return meta.tx((s) => {
      const x = isId(sid) && Object.hasOwn(s.shares, sid) ? s.shares[sid] : null;
      if (!x) throw notFound();
      const { f } = needProject(s, x.projectId, claims.userId, 'viewer');
      if (x.createdBy !== claims.userId && rank(roleIn(f, claims.userId)) < rank('admin')) throw forbidden();
      delete s.shares[sid];
      audit(claims, 'share.delete', sid);
      return { ok: true };
    });
  }

  /** Herkese açık: bağlantıyla açma. authB64 = bağlantı parçasından türetilen yetki dizgisi (base64url, 32 bayt) */
  async function openShare(sid, authB64) {
    let auth;
    try { auth = fromB64u(String(authB64 ?? '')); } catch { auth = null; }
    const generic = () => new StorageError(404, 'SHARE_UNAVAILABLE', 'bağlantı geçersiz, süresi dolmuş ya da kaldırılmış');
    if (!isId(sid) || !auth || auth.length !== 32) throw generic();
    const r = await meta.tx((s) => {
      const x = Object.hasOwn(s.shares, sid) ? s.shares[sid] : null;
      if (!x || !safeEqualHex(sha256Hex(auth), x.authHash)) throw generic();
      if (x.expiresAt <= now()) throw new StorageError(410, 'SHARE_EXPIRED', 'bağlantının süresi dolmuş');
      if (x.maxDownloads != null && x.downloads >= x.maxDownloads) throw new StorageError(410, 'SHARE_EXHAUSTED', 'indirme sınırı doldu');
      const p = Object.hasOwn(s.projects, x.projectId) ? s.projects[x.projectId] : null;
      if (!p || p.deleted) throw generic();
      const rev = x.rev ?? p.head;
      const v = p.versions.find((q) => q.rev === rev);
      if (!v) throw generic();
      x.downloads += 1;
      audit(null, 'share.open', sid, { rev });
      return { head: { projectId: p.id, rev, encMeta: p.encMeta, wrappedDek: x.wrappedDek, sha256: v.sha256, expiresAt: x.expiresAt }, key: v.key };
    });
    const bytes = await blobs.get(r.key);
    if (!bytes) fail(500, 'BLOB_MISSING', 'nesne deposunda yok');
    return { head: r.head, bytes };
  }

  return { bootstrap, putKeys, createFolder, setMember, removeMember, patchFolder, deleteFolder, putVersion, listVersions, getBlob, patchProject, deleteProject,
    createShare, listShares, deleteShare, openShare, limits: L, quotas: Q };
}
