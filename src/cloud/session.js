// Bulut depo (Ü6.9) — oturum: kilit açma, klasör / proje anahtarları, şifreli kayıt / açma / paylaşım. DOM yok.
// Açık anahtarlar YALNIZ bellekte tutulur (lock() siler); diske ya da localStorage'a hiçbir anahtar / parola yazılmaz.
import { newId, randomBytes, b64u, buildShareLink, parseShareLink } from './format.js';
import {
  createKeyBundle, unlockKeyBundle, rewrapKeyBundle, wrapForMember, unwrapForMe, wrapKey, unwrapKey, sealJson, openJson,
  encryptEnvelope, decryptEnvelope, deriveShareKeys, newKey, sha256Hex, CryptoFail,
} from './crypto.js';
import { CloudError } from './client.js';

const DAY = 86400000;
const aad = { folder: (id) => `folder:${id}`, dek: (id) => `dek:${id}`, meta: (id) => `meta:${id}`, blob: (id) => `p:${id}`, share: (id) => `share:${id}` };

export function createCloudSession({ client, now = () => Date.now() } = {}) {
  let boot = null, keys = null;
  const folderKeys = new Map(), deks = new Map();
  const needKeys = () => { if (!keys) throw new CryptoFail('LOCKED', 'bulut kasası kilitli'); return keys; };
  const folderOf = (fid) => { const f = boot?.folders.find((x) => x.id === fid); if (!f) throw new CloudError(404, 'NOT_FOUND', 'klasör yok'); return f; };
  const projectOf = (pid) => { const p = boot?.projects.find((x) => x.id === pid); if (!p) throw new CloudError(404, 'NOT_FOUND', 'proje yok'); return p; };

  async function folderKey(f) {
    const hit = folderKeys.get(f.id);
    if (hit && hit.w === f.wrappedKey) return hit.k;
    const k = await unwrapForMe(f.wrappedKey, needKeys(), aad.folder(f.id));
    folderKeys.set(f.id, { w: f.wrappedKey, k });
    return k;
  }
  async function projectDek(p) {
    const hit = deks.get(p.id);
    if (hit && hit.w === p.wrappedDek) return hit.k;
    const k = await unwrapKey(await folderKey(folderOf(p.folderId)), p.wrappedDek, aad.dek(p.id));
    deks.set(p.id, { w: p.wrappedDek, k });
    return k;
  }

  const S = {
    get boot() { return boot; },
    get unlocked() { return !!keys; },
    get needsSetup() { return !!boot && !boot.keys; },
    get userId() { return boot?.user?.id ?? null; },

    async refresh() { boot = await client.bootstrap(); return boot; },

    /** İlk kurulum: anahtar demeti + kişisel "Projelerim" klasörü */
    async setup(passphrase, { folderName = 'Projelerim' } = {}) {
      if (!boot) await S.refresh();
      if (boot.keys) throw new CloudError(409, 'KEYS_EXIST', 'kasa zaten kurulmuş');
      const r = await createKeyBundle(passphrase);
      await client.putKeys(r.bundle);
      keys = r.keys;
      boot.keys = r.bundle;
      if (boot.user.canWrite && !boot.folders.some((f) => f.kind === 'personal' && f.ownerId === boot.user.id)) await S.createFolder({ kind: 'personal', name: folderName, refresh: false });
      return S.refresh();
    },
    async unlock(passphrase) {
      if (!boot) await S.refresh();
      if (!boot.keys) throw new CloudError(404, 'NO_KEYS', 'kasa kurulmamış');
      keys = await unlockKeyBundle(boot.keys, passphrase);
      return true;
    },
    lock() { keys = null; for (const m of [folderKeys, deks]) { for (const v of m.values()) v.k.fill(0); m.clear(); } },
    async changePassphrase(oldPass, newPass) {
      const b = await rewrapKeyBundle(boot.keys, oldPass, newPass);
      await client.putKeys(b, { replace: true });
      boot.keys = b;
    },

    /** Arayüz için çözülmüş liste: klasör adları, proje adları (çözülemeyen öğe {error}) */
    async listing() {
      needKeys();
      const folders = [];
      for (const f of boot.folders) {
        let name = null, error = null;
        try { name = (await openJson(await folderKey(f), f.encName, aad.folder(f.id))).name; } catch (e) { error = e.code || 'DECRYPT'; }
        folders.push({ ...f, name, error });
      }
      const projects = [];
      for (const p of boot.projects) {
        let meta = null, error = null;
        try { meta = await openJson(await projectDek(p), p.encMeta, aad.meta(p.id)); } catch (e) { error = e.code || 'DECRYPT'; }
        projects.push({ ...p, name: meta?.name ?? null, meta, error });
      }
      return { user: boot.user, folders, projects, teamMembers: boot.teamMembers || [], limits: boot.limits };
    },

    /** Klasör oluştur. members: [{userId, pub, role}] (ekip klasörü; oluşturan kendiliğinden sahip) */
    async createFolder({ kind = 'personal', name, members = [], refresh = true }) {
      const k = needKeys();
      const id = newId(), fk = newKey();
      const m = { [boot.user.id]: { role: 'owner', wrappedKey: await wrapForMember(fk, k.pub, aad.folder(id)) } };
      for (const x of members) if (x.userId !== boot.user.id) m[x.userId] = { role: x.role || 'editor', wrappedKey: await wrapForMember(fk, x.pub, aad.folder(id)) };
      await client.createFolder({ id, kind, encName: await sealJson(fk, { name: String(name || '').slice(0, 200) }, aad.folder(id)), members: m });
      folderKeys.set(id, { w: m[boot.user.id].wrappedKey, k: fk });
      if (refresh) await S.refresh();
      return id;
    },
    async addMember(fid, { userId, pub, role = 'editor' }) {
      const fk = await folderKey(folderOf(fid));
      await client.setMember(fid, userId, { role, wrappedKey: await wrapForMember(fk, pub, aad.folder(fid)) });
      return S.refresh();
    },
    async setRole(fid, userId, role) { await client.setMember(fid, userId, { role }); return S.refresh(); },
    async removeMember(fid, userId) { await client.removeMember(fid, userId); return S.refresh(); },
    async renameFolder(fid, name) {
      const fk = await folderKey(folderOf(fid));
      await client.patchFolder(fid, { encName: await sealJson(fk, { name: String(name).slice(0, 200) }, aad.folder(fid)) });
      return S.refresh();
    },
    async deleteFolder(fid) { await client.deleteFolder(fid); folderKeys.delete(fid); return S.refresh(); },

    /** Yeni proje olarak kaydet → {projectId, rev} */
    async saveNew({ folderId, name, bytes }) {
      const fk = await folderKey(folderOf(folderId));
      const pid = newId(), dek = newKey();
      const env = await encryptEnvelope(dek, bytes, aad.blob(pid));
      const head = { baseRev: 0, folderId, wrappedDek: await wrapKey(fk, dek, aad.dek(pid)), encMeta: await sealJson(dek, { name: String(name || '').slice(0, 200), savedAt: new Date(now()).toISOString() }, aad.meta(pid)) };
      const r = await client.putVersion(pid, head, env, `${name} (şifreli)`);
      deks.set(pid, { w: head.wrappedDek, k: dek });
      await S.refresh();
      return { projectId: pid, rev: r.rev, folderId };
    },
    /** Var olan projeye yeni sürüm. Bulutta daha yeni sürüm varsa CloudError(409, 'CONFLICT', extra.head) */
    async push({ projectId, baseRev, bytes, name = null }) {
      const p = projectOf(projectId);
      const dek = await projectDek(p);
      const env = await encryptEnvelope(dek, bytes, aad.blob(projectId));
      const head = { baseRev };
      if (name != null) head.encMeta = await sealJson(dek, { name: String(name).slice(0, 200), savedAt: new Date(now()).toISOString() }, aad.meta(projectId));
      const r = await client.putVersion(projectId, head, env, `${name || ''} (şifreli)`);
      await S.refresh();
      return { projectId, rev: r.rev };
    },
    /** İndir ve çöz → {bytes, rev, name} */
    async download(projectId, rev = 'head') {
      const p = projectOf(projectId);
      const dek = await projectDek(p);
      const r = await client.blob(projectId, rev);
      if (r.sha256 && (await sha256Hex(r.bytes)) !== r.sha256) throw new CloudError(502, 'INTEGRITY', 'indirilen veri bozulmuş');
      const bytes = await decryptEnvelope(dek, r.bytes, aad.blob(projectId));
      let name = null;
      try { name = (await openJson(dek, p.encMeta, aad.meta(projectId))).name; } catch { /* ad çözülemedi */ }
      return { bytes, rev: r.rev ?? (rev === 'head' ? p.head : Number(rev)), name };
    },
    async rename(projectId, name) {
      const dek = await projectDek(projectOf(projectId));
      await client.patchProject(projectId, { encMeta: await sealJson(dek, { name: String(name).slice(0, 200), savedAt: new Date(now()).toISOString() }, aad.meta(projectId)) });
      return S.refresh();
    },
    versions: (projectId) => client.versions(projectId),
    /** Eski sürümü yeni sürüm olarak geri yükle (geçmiş silinmez) */
    async restore(projectId, rev) {
      const p = projectOf(projectId);
      const old = await S.download(projectId, rev);
      return S.push({ projectId, baseRev: p.head, bytes: old.bytes });
    },
    async deleteProject(projectId) { await client.deleteProject(projectId); deks.delete(projectId); return S.refresh(); },

    /** Paylaşım bağlantısı. rev null: her açılışta son sürüm. → {link, id, expiresAt} */
    async createShare({ projectId, rev = null, days = 7, password = '', maxDownloads = null, base }) {
      const dek = await projectDek(projectOf(projectId));
      const sid = newId(), secret = randomBytes(32);
      const salt = password ? randomBytes(16) : null;
      const sk = await deriveShareKeys(secret, { password: password || null, salt });
      const expiresAt = now() + Math.max(1, Math.min(Number(days) || 7, boot?.limits?.maxShareDays || 90)) * DAY;
      await client.createShare(projectId, { id: sid, rev, expiresAt, authHash: sk.authHash, wrappedDek: await wrapKey(sk.key, dek, aad.share(sid)), password: !!password, maxDownloads });
      sk.key.fill(0); sk.auth.fill(0);
      return { id: sid, expiresAt, link: buildShareLink(base || client.baseUrl, sid, secret, salt) };
    },
    shares: (projectId) => client.shares(projectId),
    deleteShare: (sid) => client.deleteShare(sid),
  };
  return S;
}

/** Bağlantıyla aç (hesap ya da kasa gerekmez) → {bytes, name, rev, projectId, expiresAt} */
export async function openShareLink(client, link, { password = '' } = {}) {
  const L = typeof link === 'string' ? parseShareLink(link) : link;
  if (!L) throw new CloudError(400, 'BAD_LINK', 'paylaşım bağlantısı tanınmadı');
  if (L.password && !password) throw new CryptoFail('PASSWORD', 'bu bağlantı parola istiyor');
  const sk = await deriveShareKeys(L.secret, { password: L.password ? password : null, salt: L.salt });
  let fr;
  try { fr = await client.openShare(L.sid, b64u(sk.auth)); } catch (e) {
    // parolalı bağlantıda yanlış parola sunucuda "bağlantı geçersiz" olarak görünür (yetki dizgisi parolaya bağlı)
    if (L.password && e?.status === 404) throw new CryptoFail('BAD_PASSWORD', 'parola yanlış ya da bağlantı geçersiz');
    throw e;
  }
  const { head, blob } = fr;
  if (head.sha256 && (await sha256Hex(blob)) !== head.sha256) throw new CloudError(502, 'INTEGRITY', 'indirilen veri bozulmuş');
  const dek = await unwrapKey(sk.key, head.wrappedDek, aad.share(L.sid));
  const bytes = await decryptEnvelope(dek, blob, aad.blob(head.projectId));
  let name = null;
  try { name = (await openJson(dek, head.encMeta, aad.meta(head.projectId))).name; } catch { /* ad yok */ }
  dek.fill(0);
  return { bytes, name, rev: head.rev, projectId: head.projectId, expiresAt: head.expiresAt };
}
