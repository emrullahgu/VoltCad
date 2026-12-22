import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { makeApp, newId, fakeOpaque, bundle } from './helpers.js';
import { decodeFrame } from '../src/util.js';
import { createRateLimiter } from '../src/http.js';

const blob = (n = 100) => new Uint8Array(randomBytes(n));

async function personal(A, tok, uid) {
  await A.call('PUT', '/v1/keys', { token: tok, body: bundle() });
  const fid = newId();
  const r = await A.call('POST', '/v1/folders', { token: tok, body: { id: fid, kind: 'personal', encName: fakeOpaque(), members: { [uid]: { role: 'owner', wrappedKey: fakeOpaque() } } } });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return fid;
}

test('kimliksiz istek 401; sağlık uç noktası açık; bilinmeyen yol 404, yanlış yöntem 405', async () => {
  const A = await makeApp();
  assert.equal((await A.call('GET', '/v1/bootstrap')).status, 401);
  assert.equal((await A.call('GET', '/v1/bootstrap', { token: 'a.b.c' })).status, 401);
  assert.equal((await A.call('GET', '/v1/health')).json.ok, true);
  assert.equal((await A.call('GET', '/v1/nope')).status, 404);
  assert.equal((await A.call('DELETE', '/v1/bootstrap', { token: A.signer.token({ sub: 'u' }) })).status, 405);
});

test('anahtar demeti, kişisel klasör, sürüm, çakışma, indirme, sürüm listesi', async () => {
  const A = await makeApp();
  const tok = A.signer.token({ sub: 'ali' });
  const fid = await personal(A, tok, 'ali');
  // ikinci demet reddedilir; replace ile parola değişimi (aynı açık anahtar) kabul
  const b0 = (await A.call('GET', '/v1/bootstrap', { token: tok })).json.keys;
  assert.equal((await A.call('PUT', '/v1/keys', { token: tok, body: bundle() })).status, 409);
  assert.equal((await A.call('PUT', '/v1/keys?replace=1', { token: tok, body: bundle() })).status, 400);
  assert.equal((await A.call('PUT', '/v1/keys?replace=1', { token: tok, body: { ...b0, encPriv: fakeOpaque(160) } })).status, 200);

  const pid = newId();
  const c1 = blob(500);
  let r = await A.put(tok, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, c1);
  assert.equal(r.status, 200, JSON.stringify(r.json));
  assert.equal(r.json.rev, 1);
  assert.equal(r.json.sha256, createHash('sha256').update(c1).digest('hex'));
  r = await A.put(tok, pid, { baseRev: 1 }, blob(300));
  assert.equal(r.json.rev, 2);
  // eski temelden kayıt → çakışma, head bildirilir
  r = await A.put(tok, pid, { baseRev: 1 }, blob(300));
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'CONFLICT');
  assert.equal(r.json.head, 2);
  // var olmayan proje baseRev>0 ile 404
  assert.equal((await A.put(tok, newId(), { baseRev: 3 }, blob())).status, 404);
  // indirme
  const g = await A.call('GET', `/v1/projects/${pid}/blob?rev=1`, { token: tok });
  assert.equal(g.status, 200);
  const gf = decodeFrame(g.body);
  assert.deepEqual([...gf.blob], [...c1]);
  assert.equal(gf.head.rev, 1);
  assert.equal(gf.head.sha256, createHash('sha256').update(c1).digest('hex'));
  const v = await A.call('GET', `/v1/projects/${pid}/versions`, { token: tok });
  assert.deepEqual(v.json.versions.map((x) => x.rev), [1, 2]);
  const bs = (await A.call('GET', '/v1/bootstrap', { token: tok })).json;
  assert.equal(bs.projects.length, 1);
  assert.equal(bs.projects[0].head, 2);
  assert.equal(bs.user.used, 800);
  assert.equal(bs.folders[0].role, 'owner');
  // yeniden adlandırma
  assert.equal((await A.call('PATCH', `/v1/projects/${pid}`, { token: tok, body: { encMeta: fakeOpaque() } })).status, 200);
  // başka kullanıcı göremez
  const tokB = A.signer.token({ sub: 'veli' });
  assert.equal((await A.call('GET', `/v1/projects/${pid}/blob`, { token: tokB })).status, 404);
  assert.equal((await A.put(tokB, pid, { baseRev: 2 }, blob())).status, 404);
  // denetim kaydında içerik yok, yalnız boyut / kimlik
  assert.ok(A.audit.some((e) => e.action === 'project.create' && e.size === 500));
});

test('plan: ücretsiz plan okur ve siler ama yazamaz (402)', async () => {
  const A = await makeApp();
  const pro = A.signer.token({ sub: 'ayse', plan: 'pro' });
  const fid = await personal(A, pro, 'ayse');
  const pid = newId();
  await A.put(pro, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, blob());
  const free = A.signer.token({ sub: 'ayse', plan: 'free' });
  assert.equal((await A.put(free, pid, { baseRev: 1 }, blob())).status, 402);
  assert.equal((await A.call('GET', `/v1/projects/${pid}/blob`, { token: free })).status, 200);
  assert.equal((await A.call('GET', '/v1/bootstrap', { token: free })).json.user.canWrite, false);
  assert.equal((await A.call('DELETE', `/v1/projects/${pid}`, { token: free })).status, 200);
  assert.equal(A.blobs.size(), 0);
  // silinen kimlik yeniden kullanılamaz
  assert.equal((await A.put(pro, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, blob())).status, 410);
});

test('kota (507), boyut sınırı (413), boş içerik, sürüm budama', async () => {
  const A = await makeApp({ quotas: { pro: 1000 }, limits: { maxBlobBytes: 600, maxVersions: 3 } });
  const tok = A.signer.token({ sub: 'k' });
  const fid = await personal(A, tok, 'k');
  const pid = newId();
  assert.equal((await A.put(tok, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, blob(700))).status, 413);
  assert.equal((await A.put(tok, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, new Uint8Array(0))).status, 400);
  assert.equal((await A.put(tok, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, blob(200))).status, 200);
  for (let i = 1; i <= 4; i++) assert.equal((await A.put(tok, pid, { baseRev: i }, blob(200))).status, 200);
  const v = (await A.call('GET', `/v1/projects/${pid}/versions`, { token: tok })).json;
  assert.deepEqual(v.versions.map((x) => x.rev), [3, 4, 5], 'en eski sürümler budanır');
  assert.equal(A.blobs.size(), 3, 'budanan nesneler silinir');
  // 3×200 kullanılıyor; 500 daha kotayı aşar
  const r = await A.put(tok, pid, { baseRev: 5 }, blob(500));
  assert.equal(r.status, 507);
  assert.equal(A.blobs.size(), 3, 'reddedilen yükleme nesnesi temizlenir');
});

test('paylaşım bağlantısı: yetki, süre, indirme sınırı, sabitlenmiş sürüm budanmaz, kaldırma', async () => {
  let clock = Date.now();
  const A = await makeApp({ now: () => clock, limits: { maxVersions: 2 } });
  const tok = A.signer.token({ sub: 'p1' });
  const fid = await personal(A, tok, 'p1');
  const pid = newId();
  const first = blob(50);
  await A.put(tok, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, first);
  const auth = randomBytes(32);
  const sid = newId();
  const mk = (body) => A.call('POST', `/v1/projects/${pid}/shares`, { token: tok, body: { id: sid, expiresAt: clock + 86400000, authHash: createHash('sha256').update(auth).digest('hex'), wrappedDek: fakeOpaque(), ...body } });
  assert.equal((await mk({ expiresAt: clock + 91 * 86400000 })).status, 400, '90 günden uzun olamaz');
  assert.equal((await mk({ rev: 9 })).status, 400);
  assert.equal((await mk({ rev: 1, maxDownloads: 2, password: true })).status, 201);
  // sabitlenen rev 1 budanmaz
  for (let i = 1; i <= 3; i++) await A.put(tok, pid, { baseRev: i }, blob(10));
  const revs = (await A.call('GET', `/v1/projects/${pid}/versions`, { token: tok })).json.versions.map((x) => x.rev);
  assert.ok(revs.includes(1) && revs.includes(4), revs.join());
  // yanlış yetki → genel 404 (bağlantı var mı sızdırılmaz)
  const open = (a) => A.call('POST', `/v1/s/${sid}/open`, { headers: { 'x-share-auth': Buffer.from(a).toString('base64url') } });
  assert.equal((await open(randomBytes(32))).status, 404);
  assert.equal((await A.call('POST', `/v1/s/${newId()}/open`, { headers: { 'x-share-auth': auth.toString('base64url') } })).status, 404);
  let r = await open(auth);
  assert.equal(r.status, 200);
  const fr = decodeFrame(r.body);
  assert.equal(fr.head.projectId, pid);
  assert.equal(fr.head.rev, 1);
  assert.deepEqual([...fr.blob], [...first]);
  assert.equal((await open(auth)).status, 200);
  assert.equal((await open(auth)).status, 410, 'indirme sınırı');
  const list = (await A.call('GET', `/v1/projects/${pid}/shares`, { token: tok })).json.shares;
  assert.equal(list[0].downloads, 2);
  assert.equal(list[0].password, true);
  assert.ok(!('authHash' in list[0]) && !('wrappedDek' in list[0]));
  // süre dolumu
  const sid2 = newId(), auth2 = randomBytes(32);
  await A.call('POST', `/v1/projects/${pid}/shares`, { token: tok, body: { id: sid2, expiresAt: clock + 1000, authHash: createHash('sha256').update(auth2).digest('hex'), wrappedDek: fakeOpaque() } });
  clock += 5000;
  assert.equal((await A.call('POST', `/v1/s/${sid2}/open`, { headers: { 'x-share-auth': auth2.toString('base64url') } })).status, 410);
  // kaldırma
  assert.equal((await A.call('DELETE', `/v1/shares/${sid}`, { token: A.signer.token({ sub: 'baskasi' }) })).status, 404);
  assert.equal((await A.call('DELETE', `/v1/shares/${sid}`, { token: tok })).status, 200);
});

test('ekip klasörü: üyelik aynı ekiple sınırlı, roller, çıkarma anahtar dönemini artırır', async () => {
  const A = await makeApp();
  const own = A.signer.token({ sub: 'sahip', plan: 'team', seat: { team: 'T1', role: 'admin' } });
  const ed = A.signer.token({ sub: 'editor1', plan: 'team', seat: { team: 'T1' } });
  const vw = A.signer.token({ sub: 'izleyici', plan: 'team', seat: { team: 'T1' } });
  const out = A.signer.token({ sub: 'yabanci', plan: 'team', seat: { team: 'T2' } });
  for (const t of [own, ed, vw, out]) await A.call('PUT', '/v1/keys', { token: t, body: bundle() });
  const boot = (await A.call('GET', '/v1/bootstrap', { token: own })).json;
  assert.deepEqual(boot.teamMembers.map((m) => m.userId).sort(), ['editor1', 'izleyici', 'sahip']);
  const fid = newId();
  // ekipsiz kullanıcı ekip klasörü açamaz
  const solo = A.signer.token({ sub: 'solo' });
  assert.equal((await A.call('POST', '/v1/folders', { token: solo, body: { id: newId(), kind: 'team', encName: fakeOpaque(), members: { solo: { wrappedKey: fakeOpaque() } } } })).status, 403);
  // başka ekipten üye eklenemez
  assert.equal((await A.call('POST', '/v1/folders', { token: own, body: { id: fid, kind: 'team', encName: fakeOpaque(), members: { sahip: { wrappedKey: fakeOpaque() }, yabanci: { role: 'editor', wrappedKey: fakeOpaque() } } } })).json.error, 'NOT_IN_TEAM');
  assert.equal((await A.call('POST', '/v1/folders', { token: own, body: { id: fid, kind: 'team', encName: fakeOpaque(), members: { sahip: { wrappedKey: fakeOpaque() }, editor1: { role: 'editor', wrappedKey: fakeOpaque() } } } })).status, 201);
  assert.equal((await A.call('PUT', `/v1/folders/${fid}/members/izleyici`, { token: own, body: { role: 'viewer', wrappedKey: fakeOpaque() } })).status, 200);
  assert.equal((await A.call('PUT', `/v1/folders/${fid}/members/yabanci`, { token: own, body: { role: 'viewer', wrappedKey: fakeOpaque() } })).status, 400);
  // editör yönetici atayamaz / üye ekleyemez
  assert.equal((await A.call('PUT', `/v1/folders/${fid}/members/izleyici`, { token: ed, body: { role: 'admin', wrappedKey: fakeOpaque() } })).status, 403);
  const pid = newId();
  assert.equal((await A.put(ed, pid, { baseRev: 0, folderId: fid, encMeta: fakeOpaque(), wrappedDek: fakeOpaque() }, blob())).status, 200);
  // izleyici okur, yazamaz, paylaşamaz
  assert.equal((await A.call('GET', `/v1/projects/${pid}/blob`, { token: vw })).status, 200);
  assert.equal((await A.put(vw, pid, { baseRev: 1 }, blob())).status, 403);
  assert.equal((await A.call('POST', `/v1/projects/${pid}/shares`, { token: vw, body: {} })).status, 403);
  // yabancı hiç göremez
  assert.equal((await A.call('GET', `/v1/projects/${pid}/blob`, { token: out })).status, 404);
  // ekip kotasına sayılır
  const b2 = (await A.call('GET', '/v1/bootstrap', { token: own })).json;
  assert.equal(b2.user.teamUsed, 100);
  assert.equal(b2.folders[0].members.length, 3);
  // çıkarma → keyEpoch artar; izleyici artık göremez; sahip çıkarılamaz; klasör boş değilken silinemez
  const rm = await A.call('DELETE', `/v1/folders/${fid}/members/izleyici`, { token: own });
  assert.equal(rm.json.keyEpoch, 1);
  assert.equal((await A.call('GET', `/v1/projects/${pid}/blob`, { token: vw })).status, 404);
  assert.equal((await A.call('DELETE', `/v1/folders/${fid}/members/sahip`, { token: own })).status, 403);
  assert.equal((await A.call('DELETE', `/v1/folders/${fid}`, { token: own })).status, 409);
  // editör kendi projesini silebilir; sonra klasör silinir
  assert.equal((await A.call('DELETE', `/v1/projects/${pid}`, { token: ed })).status, 200);
  assert.equal((await A.call('DELETE', `/v1/folders/${fid}`, { token: ed })).status, 403);
  assert.equal((await A.call('DELETE', `/v1/folders/${fid}`, { token: own })).status, 200);
});

test('girdi doğrulama: kimlik biçimi, opak alan, prototip anahtarları, bozuk çerçeve/JSON', async () => {
  const A = await makeApp();
  const tok = A.signer.token({ sub: 'v' });
  await A.call('PUT', '/v1/keys', { token: tok, body: bundle() });
  assert.equal((await A.call('POST', '/v1/folders', { token: tok, body: { id: '__proto__', kind: 'personal', encName: 'x', members: { v: { wrappedKey: 'y' } } } })).status, 400);
  assert.equal((await A.call('POST', '/v1/folders', { token: tok, body: { id: newId(), kind: 'personal', encName: '<script>', members: { v: { wrappedKey: 'y' } } } })).status, 400);
  assert.equal((await A.call('POST', '/v1/folders', { token: tok, body: { id: newId(), kind: 'personal', encName: 'a', members: { v: { wrappedKey: 'y' }, w: { wrappedKey: 'z' } } } })).status, 400);
  assert.equal((await A.call('PUT', '/v1/keys?replace=1', { token: tok, body: { v: 2, kdf: { alg: 'PBKDF2-SHA512', iter: 10, salt: 'a' }, pub: 'a', encPriv: 'b' } })).status, 400);
  assert.equal((await A.call('PUT', `/v1/projects/${newId()}`, { token: tok, body: new Uint8Array([1, 2, 3]) })).status, 400);
  assert.equal((await A.call('POST', '/v1/folders', { token: tok, body: new TextEncoder().encode('{bozuk') })).status, 400);
  assert.equal((await A.call('GET', '/v1/projects/%E0%A4%A/versions', { token: tok })).status, 400);
  assert.equal(({}).polluted, undefined);
});

test('CORS: izinli köken yansıtılır, diğerleri yok; güvenlik başlıkları; hız sınırı', async () => {
  let t = 0;
  const A = await makeApp({ limiter: createRateLimiter({ capacity: 2, refillPerSec: 1, now: () => t }) });
  const ok = await A.call('OPTIONS', '/v1/bootstrap', { headers: { origin: 'https://app.example' } });
  assert.equal(ok.status, 204);
  assert.equal(ok.headers['access-control-allow-origin'], 'https://app.example');
  assert.equal((await A.call('OPTIONS', '/v1/bootstrap', { headers: { origin: 'https://kotu.example' } })).status, 403);
  const tok = A.signer.token({ sub: 'r' });
  const r1 = await A.call('GET', '/v1/bootstrap', { token: tok, headers: { origin: 'https://kotu.example' } });
  assert.equal(r1.headers['access-control-allow-origin'], undefined);
  assert.equal(r1.headers['cache-control'], 'no-store');
  assert.equal(r1.headers['x-content-type-options'], 'nosniff');
  await A.call('GET', '/v1/bootstrap', { token: tok });
  const r3 = await A.call('GET', '/v1/bootstrap', { token: tok });
  assert.equal(r3.status, 429);
  assert.ok(Number(r3.headers['retry-after']) >= 1);
  t += 5000;
  assert.equal((await A.call('GET', '/v1/bootstrap', { token: tok })).status, 200);
});
