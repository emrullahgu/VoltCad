// Bulut depo (Ü6.9) uçtan uca: istemci oturumu (src/cloud/session.js) ↔ depo sunucusu (server/storage) aynı süreçte.
// Ağ açılmaz: sahte taşıyıcı egressSend biçimindeki isteği sunucunun app.handle işleyicisine verir.
// Doğrulanan ana iddia: sunucu hiçbir düz içerik, proje / klasör adı ya da anahtar görmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_QUOTAS } from '../server/storage/src/service.js';
import { createCloudClient, CloudError } from '../src/cloud/client.js';
import { openShareLink } from '../src/cloud/session.js';
import { createKeyBundle, wrapForMember, sealJson, newKey } from '../src/cloud/crypto.js';
import { utf8, fromUtf8 } from '../src/cloud/format.js';
import { planSave, conflictCopyName } from '../src/cloud/sync.js';
import { BASE, world } from './_cloud-world.js';

const SECRET_DOC = JSON.stringify({ format: 'voltcad', version: 2, note: 'GİZLİ-PANO-İÇERİĞİ', items: Array.from({ length: 300 }, (_, i) => ({ t: 'LINE', a: [i, 0], b: [i, 10] })) });

test('kurulum, kişisel klasör, kaydet, aç, sürüm, çakışma → ikisini de sakla; sunucu düz veri görmez', async () => {
  const W = await world();
  const { s } = W.sessionFor({ sub: 'ali' });
  await s.refresh();
  assert.equal(s.needsSetup, true);
  await s.setup('ali-nin uzun parolası');
  let L = await s.listing();
  assert.equal(L.folders.length, 1);
  assert.equal(L.folders[0].name, 'Projelerim');
  const fid = L.folders[0].id;

  const saved = await s.saveNew({ folderId: fid, name: 'Fabrika Ana Pano', bytes: utf8(SECRET_DOC) });
  assert.equal(saved.rev, 1);
  L = await s.listing();
  assert.equal(L.projects[0].name, 'Fabrika Ana Pano');

  // ikinci cihaz: aynı hesap, parola ile kilit açar ve indirir
  const dev2 = W.sessionFor({ sub: 'ali' }).s;
  await dev2.refresh();
  await assert.rejects(dev2.unlock('yanlış parola!!'), (e) => e.code === 'BAD_PASSPHRASE');
  await dev2.unlock('ali-nin uzun parolası');
  const got = await dev2.download(saved.projectId);
  assert.equal(fromUtf8(got.bytes), SECRET_DOC);
  assert.equal(got.name, 'Fabrika Ana Pano');
  assert.equal(got.rev, 1);

  // cihaz 2 kaydeder (rev 2); cihaz 1 eski temelden kaydetmek ister → çakışma
  await dev2.push({ projectId: saved.projectId, baseRev: 1, bytes: utf8(SECRET_DOC + ' v2') });
  await s.refresh();
  const head = (await s.listing()).projects.find((p) => p.id === saved.projectId).head;
  assert.equal(planSave({ projectId: saved.projectId, baseRev: 1 }, head), 'conflict');
  await assert.rejects(s.push({ projectId: saved.projectId, baseRev: 1, bytes: utf8('yerel') }), (e) => e instanceof CloudError && e.status === 409 && e.extra.head === 2);
  // ikisini de sakla: yerel çizim aynı klasöre çakışan kopya olarak
  const copy = await s.saveNew({ folderId: fid, name: conflictCopyName('Fabrika Ana Pano', new Date(2026, 11, 22, 10, 0)), bytes: utf8('yerel') });
  L = await s.listing();
  assert.deepEqual(L.projects.map((p) => p.name).sort(), ['Fabrika Ana Pano', 'Fabrika Ana Pano (çakışan kopya 2026-12-22 10.00)']);
  assert.equal(fromUtf8((await s.download(saved.projectId)).bytes), SECRET_DOC + ' v2', 'bulut sürümü ezilmedi');
  assert.equal(fromUtf8((await s.download(copy.projectId)).bytes), 'yerel');
  // sürüm geçmişi ve geri yükleme
  assert.deepEqual((await s.versions(saved.projectId)).versions.map((v) => v.rev), [1, 2]);
  const rs = await s.restore(saved.projectId, 1);
  assert.equal(rs.rev, 3);
  assert.equal(fromUtf8((await s.download(saved.projectId)).bytes), SECRET_DOC);
  // yeniden adlandırma
  await s.rename(copy.projectId, 'Yerel kopya');
  assert.ok((await s.listing()).projects.some((p) => p.name === 'Yerel kopya'));

  // SUNUCU TARAFI: üst veri ve nesnelerde düz metin yok
  const metaJson = JSON.stringify(W.meta.read());
  for (const leak of ['Fabrika', 'Projelerim', 'GİZLİ', 'Yerel kopya', 'ali-nin']) assert.ok(!metaJson.includes(leak), `üst veride "${leak}" sızmamalı`);
  for (const req of W.sent) {
    if (req.body == null) continue;
    const txt = typeof req.body === 'string' ? req.body : Buffer.from(req.body).toString('latin1');
    assert.ok(!txt.includes('GİZLİ') && !txt.includes('GIZLI') && !txt.includes('Fabrika'), 'gönderilen gövdede düz içerik yok');
  }

  // kilit: anahtarlar bellekten silinir
  s.lock();
  await assert.rejects(s.listing(), (e) => e.code === 'LOCKED');
});

test('paylaşım bağlantısı: hesapsız açılır, parolalı bağlantı yanlış parolayı reddeder, kaldırılınca açılmaz', async () => {
  const W = await world();
  const { s } = W.sessionFor({ sub: 'zeynep' });
  await s.setup('zeynep parolası 99');
  const fid = (await s.listing()).folders[0].id;
  const p = await s.saveNew({ folderId: fid, name: 'Aydınlatma Projesi', bytes: utf8(SECRET_DOC) });
  const open = await s.createShare({ projectId: p.projectId, days: 7, base: 'https://goruntule.test' });
  assert.ok(open.link.startsWith('https://goruntule.test/s/'));
  // bağlantının parça kısmı sunucuya hiç gitmedi
  const frag = open.link.split('#')[1];
  assert.ok(!W.sent.some((r) => (r.url + JSON.stringify(r.headers) + (typeof r.body === 'string' ? r.body : '')).includes(frag.slice(3, 40))));
  const anon = createCloudClient({ baseUrl: BASE, send: W.send, token: null });
  const r = await openShareLink(anon, open.link);
  assert.equal(fromUtf8(r.bytes), SECRET_DOC);
  assert.equal(r.name, 'Aydınlatma Projesi');

  const locked = await s.createShare({ projectId: p.projectId, rev: 1, days: 1, password: 'gizli-söz', maxDownloads: 5 });
  await assert.rejects(openShareLink(anon, locked.link), (e) => e.code === 'PASSWORD');
  await assert.rejects(openShareLink(anon, locked.link, { password: 'yanlış' }), (e) => e.code === 'BAD_PASSWORD');
  assert.equal(fromUtf8((await openShareLink(anon, locked.link, { password: 'gizli-söz' })).bytes), SECRET_DOC);
  // bağlantı kurcalanırsa (başka gizli değer) açılmaz
  const tampered = open.link.replace(/#v1\.(.)/, (m, c) => `#v1.${c === 'A' ? 'B' : 'A'}`);
  await assert.rejects(openShareLink(anon, tampered));
  const list = (await s.shares(p.projectId)).shares;
  assert.equal(list.length, 2);
  await s.deleteShare(open.id);
  await assert.rejects(openShareLink(anon, open.link), (e) => e.status === 404);
});

test('ekip klasörü: üye ekleme anahtarı uçtan uca sarar; çıkarılan üye erişemez; ücretsiz plan okur ama yazamaz', async () => {
  const W = await world();
  const A = W.sessionFor({ sub: 'mehmet', plan: 'team', seat: { team: 'EKIP1', role: 'admin' } }).s;
  const B = W.sessionFor({ sub: 'elif', plan: 'team', seat: { team: 'EKIP1', role: 'member' } }).s;
  await A.setup('mehmet uzun parola');
  await B.setup('elif uzun parola!');
  await A.refresh();
  const L = await A.listing();
  const elif = L.teamMembers.find((m) => m.userId === 'elif');
  assert.ok(elif?.pub);
  const tf = await A.createFolder({ kind: 'team', name: 'Şantiye 7', members: [] });
  // doğrulanmamış anahtara klasör anahtarı sarılmaz
  await assert.rejects(A.addMember(tf, { userId: 'elif', pub: elif.pub, role: 'editor' }), (e) => e.code === 'KEY_UNVERIFIED' && e.key.userId === 'elif');
  const ek = await A.memberKey('elif');
  assert.equal(ek.fp, await B.myFingerprint(), 'elif aynı parmak izini kendi penceresinde görür');
  A.trustKey('elif', ek.fp);
  await A.addMember(tf, { userId: 'elif', pub: elif.pub, role: 'editor' });
  const p = await A.saveNew({ folderId: tf, name: 'Kuvvetli Akım', bytes: utf8('ekip-çizimi') });
  await B.refresh();
  // saran kişinin anahtarı B'de de doğrulanır
  const fb = (await B.listing()).folders.find((f) => f.id === tf);
  assert.equal(fb.error, 'KEY_UNVERIFIED');
  assert.equal(fb.writable, false);
  assert.deepEqual([fb.key.userId, fb.key.fp], ['mehmet', await A.myFingerprint()]);
  B.trustKey('mehmet', fb.key.fp);
  const LB = await B.listing();
  assert.ok(LB.folders.some((f) => f.name === 'Şantiye 7'));
  assert.equal(fromUtf8((await B.download(p.projectId)).bytes), 'ekip-çizimi');
  await B.push({ projectId: p.projectId, baseRev: 1, bytes: utf8('elif düzenledi') });
  await A.refresh();
  assert.equal(fromUtf8((await A.download(p.projectId)).bytes), 'elif düzenledi');
  await A.removeMember(tf, 'elif');
  await B.refresh();
  assert.equal((await B.listing()).folders.some((f) => f.id === tf), false);
  await assert.rejects(B.download(p.projectId), (e) => e.status === 404);
  // abonelik bitince: okuma serbest, yazma 402
  const free = W.sessionFor({ sub: 'mehmet', plan: 'free', member: { team: 'EKIP1', role: 'admin' } }).s;
  await free.refresh();
  await free.unlock('mehmet uzun parola');
  assert.equal(free.boot.user.canWrite, false);
  assert.equal((await free.listing()).folders.some((f) => f.writable), false);
  assert.equal(fromUtf8((await free.download(p.projectId)).bytes), 'elif düzenledi');
  await assert.rejects(free.push({ projectId: p.projectId, baseRev: 2, bytes: utf8('x') }), (e) => e.status === 402);
});

const cancelled = () => Object.assign(new Error('iptal'), { code: 'CANCELLED' });

test('kasa ücretsizken kuruldu, sonra Pro: kişisel klasör sonradan açılır; iptal edilen klasör isteği de tamamlanır', async () => {
  const W = await world();
  const free = W.sessionFor({ sub: 'can', plan: 'free' }).s;
  assert.deepEqual(await free.setup('can uzun parola 1'), { folderId: null, folderError: null });
  assert.equal(await free.ensurePersonalFolder(), null, 'yazma yetkisi yoksa denemez');
  const pro = W.sessionFor({ sub: 'can', plan: 'pro' }).s;
  await pro.refresh();
  await pro.unlock('can uzun parola 1');
  assert.equal(pro.needsSetup, false);
  const fid = await pro.ensurePersonalFolder('Projelerim');
  assert.ok(fid);
  assert.equal(await pro.ensurePersonalFolder(), fid, 'ikincisi açılmaz');
  assert.equal((await pro.saveNew({ folderId: fid, name: 'X', bytes: utf8('x') })).rev, 1);
  // kurulumda ikinci önizleme (klasör) iptal edildi
  const c = W.sessionFor({ sub: 'ece' }).s;
  W.gate.before = async (r) => { if (r.url.endsWith('/v1/folders')) throw cancelled(); };
  const r = await c.setup('ece uzun parola 1');
  assert.equal(r.folderError.code, 'CANCELLED');
  assert.equal(c.unlocked, true);
  W.gate.before = null;
  assert.ok(await c.ensurePersonalFolder());
  assert.equal(c.boot.folders.length, 1);
});

test('masaüstü başlık süzgeci: sürüm gövdeden okunur; başkası kaydetmişse indirilen sürüm doğru bildirilir', async () => {
  const W = await world();
  const { s } = W.sessionFor({ sub: 'ali' });
  await s.setup('ali-nin uzun parolası');
  const p = await s.saveNew({ folderId: s.personalFolder.id, name: 'A', bytes: utf8('bir') });
  const s2 = W.sessionFor({ sub: 'ali' }).s;
  await s2.refresh(); await s2.unlock('ali-nin uzun parolası');
  await s2.push({ projectId: p.projectId, baseRev: 1, bytes: utf8('iki') });
  await s2.rename(p.projectId, 'Yeni ad');
  const got = await s.download(p.projectId); // s'nin önbelleği hâlâ rev 1
  assert.deepEqual([got.rev, fromUtf8(got.bytes), got.name], [2, 'iki', 'Yeni ad']);
  assert.equal((await s.push({ projectId: p.projectId, baseRev: got.rev, bytes: utf8('üç') })).rev, 3, 'yanlış çakışma yok');
  // kayıt, başka oturumun verdiği adı geri çevirmez
  await s2.refresh();
  assert.equal(await s2.projectName(p.projectId), 'Yeni ad');
  // sürüm / özet taşımayan yanıt hatadır, sessizce geçilmez
  const bare = createCloudClient({ baseUrl: BASE, token: 'x', send: async () => ({ ok: true, status: 200, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer }) });
  await assert.rejects(bare.blob(p.projectId), (e) => e.code === 'INTEGRITY');
});

test('kayıttan sonra ek istek gerekmez: sonraki isteğin iptali kaydı başarısız göstermez', async () => {
  const W = await world();
  const { s } = W.sessionFor({ sub: 'ali' });
  await s.setup('ali-nin uzun parolası');
  let after = false;
  W.gate.before = async (r) => { if (after) throw cancelled(); if (r.method === 'PUT') after = true; };
  const p = await s.saveNew({ folderId: s.personalFolder.id, name: 'A', bytes: utf8('bir') });
  after = false;
  assert.equal((await s.push({ projectId: p.projectId, baseRev: 1, bytes: utf8('iki') })).rev, 2);
  assert.equal(s.boot.projects[0].head, 2);
  assert.ok(s.boot.user.used > 0);
});

test('aktarım sınırı: büyük dosya gönderilmeden / indirilmeden açık hata (boyut ve sınır)', async () => {
  const W = await world();
  const rnd = new Uint8Array(300 * 1024); for (let i = 0; i < rnd.length; i += 65536) globalThis.crypto.getRandomValues(rnd.subarray(i, i + 65536));
  const web = W.sessionFor({ sub: 'ali' }).s;
  await web.setup('ali-nin uzun parolası');
  const p = await web.saveNew({ folderId: web.personalFolder.id, name: 'Büyük', bytes: rnd });
  const desk = W.sessionFor({ sub: 'ali' }, { maxTransferBytes: 200 * 1024 }).s;
  await desk.refresh(); await desk.unlock('ali-nin uzun parolası');
  const n = W.sent.length;
  await assert.rejects(desk.saveNew({ folderId: desk.personalFolder.id, name: 'B2', bytes: rnd }), (e) => e.code === 'TOO_LARGE_FOR_CLIENT' && e.extra.size > e.extra.limit);
  assert.equal(W.sent.length, n, 'hiç istek gitmedi');
  await assert.rejects(desk.download(p.projectId), (e) => e.code === 'TOO_LARGE_FOR_CLIENT' && e.extra.size > 300 * 1024 && e.extra.limit > 0);
  const link = (await web.createShare({ projectId: p.projectId })).link;
  await assert.rejects(openShareLink(createCloudClient({ baseUrl: BASE, send: W.send, token: null }), link, { maxTransferBytes: 200 * 1024 }), (e) => e.code === 'TOO_LARGE_FOR_CLIENT');
});

test('kötü niyetli sunucu: sahte klasör anahtarı, değiştirilmiş üye anahtarı ve değiştirilmiş kendi anahtarım reddedilir', async () => {
  const W = await world();
  const { s } = W.sessionFor({ sub: 'ali', plan: 'team', seat: { team: 'E', role: 'admin' } });
  await s.setup('ali-nin uzun parolası');
  const evil = (await createKeyBundle('kotu sunucu 3333')).keys;
  const fid = s.personalFolder.id, myPub = s.boot.keys.pub, evilFk = newKey();
  const plant = (kind, by) => W.meta.tx(async (st) => {
    const f = st.folders[fid];
    f.kind = kind; f.teamId = kind === 'team' ? 'E' : null;
    f.members.ali.wrappedKey = await wrapForMember(evilFk, myPub, `folder:${fid}`, evil);
    f.members.ali.wrappedBy = by;
    f.encName = await sealJson(evilFk, { name: 'Projelerim' }, `folder:${fid}`);
  });
  await plant('personal', 'ali');
  await s.refresh();
  let f = (await s.listing()).folders[0];
  assert.deepEqual([f.error, f.writable], ['GRANT_UNTRUSTED', false]);
  await assert.rejects(s.saveNew({ folderId: fid, name: 'x', bytes: utf8('gizli') }), (e) => e.code === 'GRANT_UNTRUSTED');
  // "ekip klasörü" diye sunsa da saranın parmak izi doğrulanmamıştır
  await plant('team', 'veli');
  await s.refresh();
  f = (await s.listing()).folders[0];
  assert.deepEqual([f.error, f.key.userId], ['KEY_UNVERIFIED', 'veli']);
  // doğrulanmış üyenin anahtarı sunucuda değişirse uyarı; klasör anahtarı ona sarılmaz
  const veli = W.sessionFor({ sub: 'veli', plan: 'team', seat: { team: 'E' } }).s;
  await veli.setup('veli uzun parola 1');
  await s.refresh();
  s.trustKey('veli', (await s.memberKey('veli')).fp);
  const tf = await s.createFolder({ kind: 'team', name: 'Ortak' });
  await W.meta.tx((st) => { st.users.veli.keys.pub = evil.pub; });
  await s.refresh();
  assert.equal((await s.memberKey('veli')).state, 'changed');
  const n = W.sent.length;
  await assert.rejects(s.addMember(tf, { userId: 'veli', pub: s.boot.teamMembers.find((m) => m.userId === 'veli').pub }), (e) => e.code === 'KEY_CHANGED');
  assert.equal(W.sent.length, n);
  // kendi demetimdeki pub değiştirilirse kasa açılmaz
  await W.meta.tx((st) => { st.users.ali.keys.pub = evil.pub; });
  const again = W.sessionFor({ sub: 'ali' }).s;
  await again.refresh();
  await assert.rejects(again.unlock('ali-nin uzun parolası'), (e) => e.code === 'BAD_PASSPHRASE');
  assert.equal(again.unlocked, false);
});

test('bütün verimi sil: parola gerekmez, sunucuda iz kalmaz, kasa yeniden kurulabilir', async () => {
  const W = await world();
  const { s } = W.sessionFor({ sub: 'ali' });
  await s.setup('ali-nin uzun parolası');
  await s.saveNew({ folderId: s.personalFolder.id, name: 'A', bytes: utf8('bir') });
  const locked = W.sessionFor({ sub: 'ali' }).s;
  assert.equal((await locked.deleteAccount()).projectsDeleted, 1);
  assert.equal(W.blobs.size(), 0);
  assert.ok(!JSON.stringify(W.meta.read()).includes('"ali"'));
  await locked.refresh();
  assert.equal(locked.needsSetup, true);
  await locked.setup('yepyeni parola 22');
  assert.ok(locked.personalFolder);
});

test('kota tablosu hesap servisinin kademe tablosuyla aynı (src/license/plans.js varsa)', async (t) => {
  let plans;
  try { plans = (await import('../src/license/plans.js')).PLANS; } catch (e) { if (e.code !== 'ERR_MODULE_NOT_FOUND') throw e; return t.skip('hesap/yetki birimi henüz birleşmedi'); }
  for (const [id, p] of Object.entries(plans)) assert.equal(DEFAULT_QUOTAS[id], p.cloudGb * 1024 ** 3, id);
});
