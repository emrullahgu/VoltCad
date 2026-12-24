// Bulut depo (Ü6.9) — oturum: kilit açma, klasör / proje anahtarları, şifreli kayıt / açma / paylaşım. DOM yok.
// Açık anahtarlar YALNIZ bellekte tutulur (lock() siler); diske ya da localStorage'a hiçbir anahtar / parola yazılmaz.
import { newId, randomBytes, b64u, buildShareLink, parseShareLink } from './format.js';
import {
  createKeyBundle, unlockKeyBundle, rewrapKeyBundle, wrapForMember, unwrapForMe, wrapKey, unwrapKey, sealJson, openJson,
  encryptEnvelope, decryptEnvelope, deriveShareKeys, newKey, sha256Hex, fingerprint, grantSender, CryptoFail,
} from './crypto.js';
import { CloudError } from './client.js';

const DAY = 86400000;
const aad = { folder: (id) => `folder:${id}`, dek: (id) => `dek:${id}`, meta: (id) => `meta:${id}`, blob: (id) => `p:${id}`, share: (id) => `share:${id}` };

const WRITE_ROLES = ['owner', 'admin', 'editor'];

/** Doğrulanmış anahtar parmak izleri: kullanıcı kimliği → [parmak izi…] (kasasını yeniden kuran kişinin eski anahtarıyla
 *  sardığı klasörler de açılabilsin diye birden çok). Arayüz kalıcı bir uygulama verir; bu, bellek içidir. */
export function memoryPins() { const m = {}; return { all: () => m, add: (uid, fp) => { m[uid] = [...(m[uid] || []), fp]; } }; }

/**
 *   pins              doğrulanmış parmak izleri {all(), add(userId, fp)} (memoryPins biçimi)
 *   maxTransferBytes  bu istemcinin tek istekte taşıyabildiği en büyük gövde (masaüstü çıkış kapısı: 32 MB)
 */
export function createCloudSession({ client, now = () => Date.now(), pins = memoryPins(), maxTransferBytes = Infinity } = {}) {
  let boot = null, keys = null;
  const folderKeys = new Map(), deks = new Map();
  const needKeys = () => { if (!keys) throw new CryptoFail('LOCKED', 'bulut kasası kilitli'); return keys; };
  const folderOf = (fid) => { const f = boot?.folders.find((x) => x.id === fid); if (!f) throw new CloudError(404, 'NOT_FOUND', 'klasör yok'); return f; };
  const projectOf = (pid) => { const p = boot?.projects.find((x) => x.id === pid); if (!p) throw new CloudError(404, 'NOT_FOUND', 'proje yok'); return p; };

  /** Bir kullanıcının anahtarı: 'ok' (doğrulanmış) | 'new' (hiç doğrulanmamış) | 'changed' (doğrulanandan farklı) */
  async function keyState(userId, pub) {
    const fp = await fingerprint(pub);
    const all = pins.all(), known = Object.hasOwn(all, String(userId)) ? all[userId] : [];
    return { userId, fp, known: known.at(-1) ?? null, state: known.includes(fp) ? 'ok' : known.length ? 'changed' : 'new' };
  }
  const untrusted = (k) => Object.assign(new CryptoFail(k.state === 'changed' ? 'KEY_CHANGED' : 'KEY_UNVERIFIED', 'anahtar parmak izi doğrulanmadı'), { key: k });
  /** Klasör anahtarını saran: ben ('me') ya da {userId, fp, known, state} */
  async function granter(f) {
    const spk = grantSender(f.wrappedKey);
    if (spk === needKeys().pub) return 'me';
    const k = await keyState(f.wrappedBy, spk);
    // saranın hesabı silinmiş olabilir (kimliği takma ad olur): parmak izi doğrulanmış herhangi biri yeter
    if (k.state === 'new' && Object.values(pins.all()).flat().includes(k.fp)) k.state = 'ok';
    return k;
  }
  async function folderKey(f) {
    const hit = folderKeys.get(f.id);
    if (hit && hit.w === f.wrappedKey) return hit.k;
    const g = await granter(f);
    if (g !== 'me') {
      if (f.kind === 'personal') throw new CryptoFail('GRANT_UNTRUSTED', 'kişisel klasör anahtarı başkası tarafından sarılmış');
      if (g.state !== 'ok') throw untrusted(g);
    }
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

  const overhead = 80 * 1024; // çerçeve başlığı payı
  const transferLimit = () => (Number.isFinite(maxTransferBytes) ? Math.max(0, maxTransferBytes - overhead) : Infinity);
  function checkSize(size) {
    const limit = Math.min(boot?.limits?.maxBlobBytes ?? Infinity, transferLimit());
    if (size > limit) throw new CloudError(413, 'TOO_LARGE_FOR_CLIENT', 'dosya çok büyük', { size, limit });
  }
  const sealMeta = (dek, pid, name) => sealJson(dek, { name: String(name || '').slice(0, 200), savedAt: new Date(now()).toISOString() }, aad.meta(pid));
  /** Kayıt başarılı: önbelleği yerelde güncelle. Yeniden istek ATILMAZ — iptal edilen ya da kopan ikinci istek, yapılmış
   *  bir kaydı "başarısız" gösterip eski baseRev bırakırdı. */
  function noteSaved(pid, r, patch = {}) {
    let p = boot.projects.find((x) => x.id === pid);
    if (!p) boot.projects.push(p = { id: pid, createdBy: boot.user.id });
    Object.assign(p, patch, { head: r.rev, size: r.size, updatedAt: now(), updatedBy: boot.user.id });
    const f = boot.folders.find((x) => x.id === p.folderId), u = boot.user;
    if (f?.kind === 'team') { if (Number.isFinite(u.teamUsed)) u.teamUsed += r.size || 0; } else if (Number.isFinite(u.used)) u.used += r.size || 0;
  }

  const S = {
    get boot() { return boot; },
    get unlocked() { return !!keys; },
    get needsSetup() { return !!boot && !boot.keys; },
    get userId() { return boot?.user?.id ?? null; },

    async refresh() { boot = await client.bootstrap(); return boot; },

    /** İlk kurulum: anahtar demeti + kişisel klasör. Klasör açılamazsa (ör. gönderim iptal) kasa yine kurulmuştur:
     *  → {folderId | null, folderError | null}; klasör ensurePersonalFolder() ile sonra tamamlanır. */
    async setup(passphrase, { folderName = 'Projelerim' } = {}) {
      if (!boot) await S.refresh();
      if (boot.keys) throw new CloudError(409, 'KEYS_EXIST', 'kasa zaten kurulmuş');
      const r = await createKeyBundle(passphrase);
      await client.putKeys(r.bundle);
      keys = r.keys;
      boot.keys = r.bundle;
      try { return { folderId: await S.ensurePersonalFolder(folderName, { fresh: true }), folderError: null }; } catch (e) { return { folderId: null, folderError: e }; }
    },
    get personalFolder() { return boot?.folders.find((f) => f.kind === 'personal' && f.ownerId === boot.user.id) || null; },
    /** Yazabilen kullanıcının kişisel klasörü yoksa aç (ücretsizken kurulan kasa, yarım kalan kurulum). → kimlik ya da null.
     *  fresh: önbellek yeni alındı; değilse başka cihazda açılmış olabilir diye önce yenilenir. */
    async ensurePersonalFolder(name = 'Projelerim', { fresh = false } = {}) {
      if (S.personalFolder) return S.personalFolder.id;
      if (!boot?.user?.canWrite) return null;
      if (!fresh) { await S.refresh(); if (S.personalFolder) return S.personalFolder.id; }
      return S.createFolder({ kind: 'personal', name });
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
        let name = null, error = null, key = null;
        try { name = (await openJson(await folderKey(f), f.encName, aad.folder(f.id))).name; } catch (e) { error = e.code || 'DECRYPT'; key = e.key || null; }
        // writable: rol + abonelik (ekip klasöründe etkin koltuk) + anahtar açılabiliyor · key: doğrulanmayı bekleyen parmak izi
        folders.push({ ...f, name, error, key, writable: !error && WRITE_ROLES.includes(f.role) && f.canWrite !== false && !!boot.user.canWrite });
      }
      const projects = [];
      for (const p of boot.projects) {
        let meta = null, error = null;
        try { meta = await openJson(await projectDek(p), p.encMeta, aad.meta(p.id)); } catch (e) { error = e.code || 'DECRYPT'; }
        projects.push({ ...p, name: meta?.name ?? null, meta, error });
      }
      return { user: boot.user, folders, projects, teamMembers: boot.teamMembers || [], limits: boot.limits };
    },

    // ---- anahtar doğrulama (parmak izi)
    myFingerprint: () => fingerprint(needKeys().pub),
    /** Ekip üyesinin sunucudan gelen anahtarının durumu → {userId, fp, known, state} */
    memberKey(userId) {
      const m = (boot?.teamMembers || []).find((x) => x.userId === userId);
      if (!m) throw new CloudError(404, 'NOT_FOUND', 'üye yok');
      return keyState(userId, m.pub);
    },
    /** Kullanıcı parmak izini kişiyle karşılaştırıp onayladı */
    trustKey(userId, fp) { pins.add(userId, fp); },
    async _wrapMember(fk, fid, userId, pub) {
      const k = await keyState(userId, pub);
      if (k.state !== 'ok') throw untrusted(k); // doğrulanmamış anahtara klasör anahtarı SARILMAZ
      return wrapForMember(fk, pub, aad.folder(fid), needKeys());
    },

    /** Klasör oluştur. members: [{userId, pub, role}] (ekip klasörü; oluşturan kendiliğinden sahip) */
    async createFolder({ kind = 'personal', name, members = [] }) {
      const k = needKeys(), me = boot.user.id;
      const id = newId(), fk = newKey();
      const m = { [me]: { role: 'owner', wrappedKey: await wrapForMember(fk, k.pub, aad.folder(id), k) } };
      for (const x of members) if (x.userId !== me) m[x.userId] = { role: x.role || 'editor', wrappedKey: await S._wrapMember(fk, id, x.userId, x.pub) };
      const encName = await sealJson(fk, { name: String(name || '').slice(0, 200) }, aad.folder(id));
      await client.createFolder({ id, kind, encName, members: m });
      folderKeys.set(id, { w: m[me].wrappedKey, k: fk });
      boot.folders.push({ id, kind, teamId: kind === 'team' ? boot.user.teamId : null, ownerId: me, encName, role: 'owner', wrappedKey: m[me].wrappedKey, wrappedBy: me, keyEpoch: 0, canWrite: true,
        members: Object.entries(m).map(([userId, v]) => ({ userId, role: v.role })) });
      return id;
    },
    async addMember(fid, { userId, pub, role = 'editor' }) {
      const fk = await folderKey(folderOf(fid));
      await client.setMember(fid, userId, { role, wrappedKey: await S._wrapMember(fk, fid, userId, pub) });
      return S.refresh();
    },
    async setRole(fid, userId, role) { await client.setMember(fid, userId, { role }); return S.refresh(); },
    /** → {sharesRemoved}: çıkarılan üyenin oluşturduğu bağlantılar da kapanır */
    async removeMember(fid, userId) { const r = await client.removeMember(fid, userId); await S.refresh(); return r; },
    async renameFolder(fid, name) {
      const fk = await folderKey(folderOf(fid));
      await client.patchFolder(fid, { encName: await sealJson(fk, { name: String(name).slice(0, 200) }, aad.folder(fid)) });
      return S.refresh();
    },
    async deleteFolder(fid, { withProjects = false } = {}) { await client.deleteFolder(fid, { withProjects }); folderKeys.delete(fid); return S.refresh(); },
    /** Depodaki bütün verimi sil (KVKK md. 7, 11); kasa parolası gerekmez */
    async deleteAccount() { if (!boot) await S.refresh(); const r = await client.deleteAccount(boot.user.id); S.lock(); boot = null; return r; },

    /** Yeni proje olarak kaydet → {projectId, rev} */
    async saveNew({ folderId, name, bytes }) {
      const fk = await folderKey(folderOf(folderId));
      const pid = newId(), dek = newKey();
      const env = await encryptEnvelope(dek, bytes, aad.blob(pid));
      checkSize(env.length);
      const head = { baseRev: 0, folderId, wrappedDek: await wrapKey(fk, dek, aad.dek(pid)), encMeta: await sealMeta(dek, pid, name) };
      const r = await client.putVersion(pid, head, env, `${name} (şifreli)`);
      deks.set(pid, { w: head.wrappedDek, k: dek });
      noteSaved(pid, r, { folderId, wrappedDek: head.wrappedDek, encMeta: head.encMeta });
      return { projectId: pid, rev: r.rev, folderId };
    },
    /** Var olan projeye yeni sürüm. Bulutta daha yeni sürüm varsa CloudError(409, 'CONFLICT', extra.head).
     *  Proje adı GÖNDERİLMEZ: ad yalnız rename() ile değişir (eski adı taşıyan bir çizim yeni adı geri çevirmesin). */
    async push({ projectId, baseRev, bytes, label = '' }) {
      const dek = await projectDek(projectOf(projectId));
      const env = await encryptEnvelope(dek, bytes, aad.blob(projectId));
      checkSize(env.length);
      const r = await client.putVersion(projectId, { baseRev }, env, `${label} (şifreli)`.trim());
      noteSaved(projectId, r);
      return { projectId, rev: r.rev };
    },
    /** Önbellekteki güncel proje adı (çözülemezse null) */
    async projectName(projectId) {
      try { const p = projectOf(projectId); return (await openJson(await projectDek(p), p.encMeta, aad.meta(projectId))).name; } catch { return null; }
    },
    /** İndir ve çöz → {bytes, rev, name} */
    async download(projectId, rev = 'head') {
      const p = projectOf(projectId);
      const dek = await projectDek(p);
      const r = await client.blob(projectId, rev, { maxBytes: transferLimit() });
      if ((await sha256Hex(r.bytes)) !== r.sha256 || (rev !== 'head' && r.rev !== Number(rev))) throw new CloudError(502, 'INTEGRITY', 'indirilen veri bozulmuş');
      const bytes = await decryptEnvelope(dek, r.bytes, aad.blob(projectId));
      if (r.encMeta) p.encMeta = r.encMeta;
      if (rev === 'head') p.head = r.rev;
      return { bytes, rev: r.rev, name: await S.projectName(projectId) };
    },
    async rename(projectId, name) {
      const dek = await projectDek(projectOf(projectId));
      await client.patchProject(projectId, { encMeta: await sealMeta(dek, projectId, name) });
      return S.refresh();
    },
    versions: (projectId) => client.versions(projectId),
    /** Eski sürümü yeni sürüm olarak geri yükle (geçmiş silinmez) */
    async restore(projectId, rev, { baseRev = projectOf(projectId).head } = {}) {
      const old = await S.download(projectId, rev);
      return S.push({ projectId, baseRev, bytes: old.bytes });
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
export async function openShareLink(client, link, { password = '', maxTransferBytes = Infinity } = {}) {
  const L = typeof link === 'string' ? parseShareLink(link) : link;
  if (!L) throw new CloudError(400, 'BAD_LINK', 'paylaşım bağlantısı tanınmadı');
  if (L.password && !password) throw new CryptoFail('PASSWORD', 'bu bağlantı parola istiyor');
  const sk = await deriveShareKeys(L.secret, { password: L.password ? password : null, salt: L.salt });
  let fr;
  try { fr = await client.openShare(L.sid, b64u(sk.auth), { maxBytes: Number.isFinite(maxTransferBytes) ? maxTransferBytes - 80 * 1024 : null }); } catch (e) {
    // parolalı bağlantıda yanlış parola sunucuda "bağlantı geçersiz" olarak görünür (yetki dizgisi parolaya bağlı)
    if (L.password && e?.status === 404) throw new CryptoFail('BAD_PASSWORD', 'parola yanlış ya da bağlantı geçersiz');
    throw e;
  }
  const { head, blob } = fr;
  if ((await sha256Hex(blob)) !== head.sha256) throw new CloudError(502, 'INTEGRITY', 'indirilen veri bozulmuş');
  const dek = await unwrapKey(sk.key, head.wrappedDek, aad.share(L.sid));
  const bytes = await decryptEnvelope(dek, blob, aad.blob(head.projectId));
  let name = null;
  try { name = (await openJson(dek, head.encMeta, aad.meta(head.projectId))).name; } catch { /* ad yok */ }
  dek.fill(0);
  return { bytes, name, rev: head.rev, projectId: head.projectId, expiresAt: head.expiresAt };
}
