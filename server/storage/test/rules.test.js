// Ekip üyeliği denetimi, bölünmez kayıt, paylaşım koruması, kota, hesap silme (KVKK) ve saklama süresi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { makeApp, newId, fakeOpaque, bundle } from './helpers.js';
import { createMetaStore } from '../src/meta.js';
import { createMemoryStore } from '../src/blobstore.js';
import { createStorageService, DEFAULT_QUOTAS } from '../src/service.js';
import { normalizeClaims } from '../src/auth.js';

const blob = (n = 100) => new Uint8Array(randomBytes(n));
const SVC = 'servis-gizli-'.padEnd(40, 'x');
const seat = (team, role = 'member') => ({ seat: { team, role } });

async function folder(A, tok, uid, kind = 'personal', others = {}) {
  await A.call('PUT', '/v1/keys', { token: tok, body: bundle() });
  const id = newId();
  const r = await A.call('POST', '/v1/folders', { token: tok, body: { id, kind, encName: fakeOpaque(), members: { [uid]: { wrappedKey: fakeOpaque() }, ...others } } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return id;
}
async function project(A, tok, fid, n = 100) {
  const pid = newId();
  const r = await A.put(tok, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, blob(n));
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return pid;
}
async function share(A, tok, pid, over = {}, clock = Date.now()) {
  const auth = randomBytes(32), sid = newId();
  const r = await A.call('POST', `/v1/projects/${pid}/shares`, { token: tok, body: { id: sid, expiresAt: clock + 80 * 86400000, authHash: createHash('sha256').update(auth).digest('hex'), wrappedDek: fakeOpaque(), ...over } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return { sid, open: (a = auth, q = '', opt = {}) => A.call('POST', `/v1/s/${sid}/open${q}`, { headers: { 'x-share-auth': Buffer.from(a).toString('base64url') }, ...opt }) };
}
async function team(opts = {}) {
  const A = await makeApp({ serviceToken: SVC, ...opts });
  const own = A.signer.token({ sub: 'sahip', plan: 'team', ...seat('T1', 'owner') });
  const ed = A.signer.token({ sub: 'b', plan: 'team', ...seat('T1') });
  await A.call('PUT', '/v1/keys', { token: ed, body: bundle() });
  const fid = await folder(A, own, 'sahip', 'team', { b: { role: 'editor', wrappedKey: fakeOpaque() } });
  return { A, own, ed, fid, pid: await project(A, own, fid) };
}

test('ekipten çıkarılan (kendi Pro planlı) kullanıcı, klasörden elle çıkarılmasa da okuyamaz ve yazamaz', async () => {
  const { A, ed, fid, pid } = await team();
  assert.equal((await A.put(ed, pid, { baseRev: 1 }, blob())).status, 200);
  for (const other of [{ plan: 'pro' }, { plan: 'team', ...seat('T2') }]) {
    const t = A.signer.token({ sub: 'b', ...other });
    assert.equal((await A.put(t, pid, { baseRev: 2 }, blob())).status, 404);
    assert.equal((await A.call('GET', `/v1/projects/${pid}/blob`, { token: t })).status, 404);
    assert.equal((await A.call('GET', `/v1/projects/${pid}/versions`, { token: t })).status, 404);
    assert.equal((await A.call('POST', `/v1/projects/${pid}/shares`, { token: t, body: {} })).status, 404);
    assert.equal((await A.call('DELETE', `/v1/projects/${pid}`, { token: t })).status, 404);
    const bs = (await A.call('GET', '/v1/bootstrap', { token: t })).json;
    assert.equal(bs.folders.some((f) => f.id === fid), false);
    assert.equal(bs.projects.length, 0);
  }
});

test('ekip aboneliği bitti ama üyelik sürüyor (member talebi): okur, indirir; yazamaz, paylaşamaz, üye yönetemez', async () => {
  const { A, fid, pid } = await team();
  const t = A.signer.token({ sub: 'sahip', plan: 'pro', member: { team: 'T1', role: 'owner' } });
  assert.equal((await A.call('GET', `/v1/projects/${pid}/blob`, { token: t })).status, 200);
  const f = (await A.call('GET', '/v1/bootstrap', { token: t })).json.folders.find((x) => x.id === fid);
  assert.equal(f.canWrite, false);
  assert.equal((await A.put(t, pid, { baseRev: 1 }, blob())).json.error, 'TEAM_REQUIRED');
  assert.equal((await A.call('POST', `/v1/projects/${pid}/shares`, { token: t, body: {} })).status, 402);
  assert.equal((await A.call('PUT', `/v1/folders/${fid}/members/b`, { token: t, body: { role: 'viewer' } })).status, 402);
  assert.equal((await A.call('PATCH', `/v1/folders/${fid}`, { token: t, body: { encName: fakeOpaque() } })).status, 402);
});

test('servis ucu: ekipten çıkarma üyelikleri ve bağlantıları siler, eski belirteci keser; gizli değersiz çağrılamaz', async () => {
  let clock = Date.now();
  const { A, own, ed, fid, pid } = await team({ now: () => clock });
  const sh = await share(A, ed, pid);
  assert.equal((await sh.open()).status, 200);
  const url = '/v1/service/teams/T1/members/b';
  assert.equal((await A.call('DELETE', url)).status, 401);
  assert.equal((await A.call('DELETE', url, { token: ed })).status, 401, 'kullanıcı belirteci yetmez');
  assert.equal((await A.call('DELETE', url, { token: SVC + 'y' })).status, 401);
  clock += 2000;
  const r = await A.call('DELETE', url, { token: SVC });
  assert.deepEqual(r.json, { ok: true, folders: 1, sharesRemoved: 1 });
  assert.equal((await sh.open()).status, 404);
  assert.equal((await A.call('GET', '/v1/bootstrap', { token: ed })).json.error, 'TOKEN_STALE', 'çıkarmadan önce verilmiş belirteç');
  const fresh = A.signer.token({ sub: 'b', plan: 'pro', iat: Math.floor(clock / 1000) + 1 });
  assert.equal((await A.call('GET', '/v1/bootstrap', { token: fresh })).status, 200);
  assert.deepEqual((await A.call('GET', '/v1/bootstrap', { token: own })).json.folders.find((x) => x.id === fid).members.map((m) => m.userId), ['sahip']);
  // sahip çıkarılırsa klasör kalan üyeye geçer
  const B = await team();
  assert.equal((await B.A.call('DELETE', '/v1/service/teams/T1/members/sahip', { token: SVC })).json.folders, 1);
  assert.equal((await B.A.call('GET', '/v1/bootstrap', { token: B.ed })).json.folders[0].role, 'owner');
  // tanımlı değilse uç yoktur
  const C = await makeApp();
  assert.equal((await C.call('DELETE', url, { token: SVC })).status, 404);
});

test('klasörden çıkarılan üyenin paylaşım bağlantıları kapanır, başkalarınınki kalır', async () => {
  const { A, own, ed, fid, pid } = await team();
  const mine = await share(A, ed, pid), his = await share(A, own, pid);
  const r = await A.call('DELETE', `/v1/folders/${fid}/members/b`, { token: own });
  assert.equal(r.json.sharesRemoved, 1);
  await A.put(own, pid, { baseRev: 1 }, blob());
  assert.equal((await mine.open()).status, 404);
  assert.equal((await his.open()).status, 200);
});

test('bağlantı başına yanlış parola sınırı: adres değiştirmek denemeyi hızlandırmaz; doğru parola hakkı harcamaz', async () => {
  let clock = Date.now();
  const A = await makeApp({ now: () => clock });
  const tok = A.signer.token({ sub: 'p' });
  const pid = await project(A, tok, await folder(A, tok, 'p'));
  const sh = await share(A, tok, pid, {}, clock);
  for (let i = 0; i < 30; i++) assert.equal((await sh.open(undefined, '', { ip: `10.0.0.${i}` })).status, 200, 'doğru açılışlar sayılmaz');
  const st = [];
  for (let i = 0; i < 25; i++) st.push(await sh.open(randomBytes(32), '', { ip: `10.1.0.${i}` }));
  assert.equal(st.filter((r) => r.status === 404).length, 20);
  assert.equal(st.at(-1).status, 429);
  assert.ok(Number(st.at(-1).headers['retry-after']) >= 1);
  clock += 60000;
  assert.equal((await sh.open(undefined, '', { ip: '10.2.0.1' })).status, 200);
});

test('üst veri yazılamazsa sürüm ilerlemez: head eski, içerik okunur, yeniden deneme çakışmaz', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-tx-'));
  let boom = false;
  const fsImpl = { ...fs.promises, open: async (...a) => { if (boom) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); return fs.promises.open(...a); } };
  const meta = await createMetaStore({ file: path.join(dir, 'meta.json'), fsImpl });
  const blobs = createMemoryStore();
  const s = createStorageService({ meta, blobs });
  const me = normalizeClaims({ sub: 'u', plan: 'pro', exp: 1 });
  await s.putKeys(me, bundle());
  const fid = newId(), pid = newId();
  await s.createFolder(me, { id: fid, kind: 'personal', encName: fakeOpaque(), members: { u: { wrappedKey: fakeOpaque() } } });
  const v1 = blob();
  await s.putVersion(me, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, v1);
  boom = true;
  await assert.rejects(s.putVersion(me, pid, { baseRev: 1 }, blob()), /ENOSPC/);
  assert.equal(blobs.size(), 1, 'yüklenen nesne temizlenir');
  const g = await s.getBlob(me, pid);
  assert.equal(g.rev, 1);
  assert.deepEqual(g.bytes, v1);
  boom = false;
  assert.equal((await s.putVersion(me, pid, { baseRev: 1 }, blob())).rev, 2);
});

test('kota: imzalı limits.cloudGb esas alınır; yoksa kademe tablosu; Team koltuğunda kişisel alan Pro kotası', async () => {
  const GB = 1024 ** 3;
  const A = await makeApp();
  const quota = async (p) => { const u = (await A.call('GET', '/v1/bootstrap', { token: A.signer.token({ sub: 'q', ...p }) })).json.user; return [u.quota / GB, u.teamQuota / GB || null]; };
  assert.deepEqual(await quota({ plan: 'pro', limits: { cloudGb: 70 } }), [70, null]);
  assert.deepEqual(await quota({ plan: 'pro' }), [50, null]);
  assert.deepEqual(await quota({ plan: 'standard' }), [5, null]);
  assert.deepEqual(await quota({ plan: 'team', limits: { cloudGb: 250 }, ...seat('T1') }), [50, 250]);
  assert.equal(DEFAULT_QUOTAS.edu, 10 * GB);
  // küçük imzalı kota uygulanır (0 GB → 507)
  const t = A.signer.token({ sub: 'z', plan: 'pro', limits: { cloudGb: 0 } });
  const fid = await folder(A, t, 'z');
  assert.equal((await A.put(t, newId(), { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, blob())).status, 507);
});

test('istemcinin alabileceğinden büyük dosya: içerik yerine 413 ve boyut; paylaşım indirme hakkı harcanmaz', async () => {
  const A = await makeApp();
  const tok = A.signer.token({ sub: 'm' });
  const pid = await project(A, tok, await folder(A, tok, 'm'), 500);
  const r = await A.call('GET', `/v1/projects/${pid}/blob?rev=head&max=400`, { token: tok });
  assert.equal(r.status, 413);
  assert.deepEqual([r.json.error, r.json.size, r.json.limit], ['TOO_LARGE_FOR_CLIENT', 500, 400]);
  assert.equal((await A.call('GET', `/v1/projects/${pid}/blob?max=600`, { token: tok })).status, 200);
  const sh = await share(A, tok, pid, { maxDownloads: 1 });
  assert.equal((await sh.open(undefined, '?max=400')).status, 413);
  assert.equal((await sh.open(undefined, '?max=600')).status, 200);
});

test('hesap silme: kişisel veri, nesneler, anahtarlar, bağlantılar gider; ekip kayıtlarında kimlik takma ad olur', async () => {
  const { A, own, ed, pid } = await team();
  await A.put(ed, pid, { baseRev: 1 }, blob());
  const pf = await folder(A, ed, 'b');
  const pp = await project(A, ed, pf);
  const s1 = await share(A, ed, pid), s2 = await share(A, ed, pp);
  const before = A.blobs.size();
  assert.equal((await A.call('DELETE', '/v1/account', { token: ed, body: { confirm: 'x' } })).status, 400);
  const r = await A.call('DELETE', '/v1/account', { token: ed, body: { confirm: 'b' } });
  assert.deepEqual([r.json.projectsDeleted, r.json.foldersDeleted], [1, 1]);
  assert.equal(A.blobs.size(), before - 1);
  assert.equal((await s1.open()).status, 404);
  assert.equal((await s2.open()).status, 404);
  const st = A.meta.read();
  assert.equal(st.users.b, undefined);
  assert.equal(st.projects[pp], undefined, 'kişisel projenin mezar taşı da kalmaz');
  assert.ok(!/"(by|createdBy|addedBy|wrappedBy|ownerId)":"b"/.test(JSON.stringify(st)));
  assert.match(st.projects[pid].versions[1].by, /^silinmis:/);
  assert.equal((await A.call('GET', `/v1/projects/${pid}/blob`, { token: own })).status, 200, 'ekip projesi durur');
  // sahibi silinince klasör kalan üyeye geçer; üye kalmazsa silinir (servis ucu)
  const B = await team();
  assert.equal((await B.A.call('DELETE', '/v1/service/users/sahip', { token: SVC })).json.foldersTransferred, 1);
  assert.equal((await B.A.call('DELETE', '/v1/service/users/b', { token: SVC })).json.foldersDeleted, 1);
  assert.equal(B.A.blobs.size(), 0);
});

test('klasörü içindekilerle silme; nesne silinemezse listede kalır ve purge yeniden dener; mezar taşı süresi', async () => {
  let clock = Date.now();
  const A = await makeApp({ now: () => clock });
  const tok = A.signer.token({ sub: 'k' });
  const fid = await folder(A, tok, 'k');
  const pid = await project(A, tok, fid);
  assert.equal((await A.call('DELETE', `/v1/folders/${fid}`, { token: tok })).status, 409);
  const del = A.blobs.del;
  A.blobs.del = async () => { throw new Error('S3 yok'); };
  assert.equal((await A.call('DELETE', `/v1/folders/${fid}?projects=1`, { token: tok })).json.projectsDeleted, 1);
  assert.equal(A.blobs.size(), 1);
  A.blobs.del = del;
  await A.service.purge();
  assert.equal(A.blobs.size(), 0);
  assert.deepEqual(Object.keys(A.meta.read().trash), []);
  assert.ok(A.meta.read().projects[pid].deleted);
  clock += 91 * 86400000;
  assert.equal((await A.service.purge()).tombstones, 1);
  assert.equal(A.meta.read().projects[pid], undefined);
});
