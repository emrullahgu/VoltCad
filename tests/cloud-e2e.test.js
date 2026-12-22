// Bulut depo (Ü6.9) uçtan uca: istemci oturumu (src/cloud/session.js) ↔ depo sunucusu (server/storage) aynı süreçte.
// Ağ açılmaz: sahte taşıyıcı egressSend biçimindeki isteği sunucunun app.handle işleyicisine verir.
// Doğrulanan ana iddia: sunucu hiçbir düz içerik, proje / klasör adı ya da anahtar görmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createMetaStore } from '../server/storage/src/meta.js';
import { createMemoryStore } from '../server/storage/src/blobstore.js';
import { createStorageService } from '../server/storage/src/service.js';
import { createStorageApp, createRateLimiter } from '../server/storage/src/http.js';
import { createEd25519Verifier } from '../server/storage/src/auth.js';
import { createCloudClient, CloudError } from '../src/cloud/client.js';
import { createCloudSession, openShareLink } from '../src/cloud/session.js';
import { utf8, fromUtf8 } from '../src/cloud/format.js';
import { planSave, conflictCopyName } from '../src/cloud/sync.js';

const BASE = 'https://depo.test';

async function world() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const kid = 'k';
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url');
  const tokenFor = (payload) => {
    const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const h = b({ alg: 'EdDSA', kid }), p = b({ aud: 'voltcad-storage', exp: now + 600, plan: 'pro', ...payload });
    return `${h}.${p}.${sign(null, Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
  };
  const meta = await createMetaStore();
  const blobs = createMemoryStore();
  const service = createStorageService({ meta, blobs });
  const app = createStorageApp({ service, verifier: createEd25519Verifier({ keys: { [kid]: pub } }), limiter: createRateLimiter({ capacity: 1e6, refillPerSec: 1e6 }) });
  const sent = [];
  const send = async (req) => {
    sent.push(req);
    const u = new URL(req.url);
    assert.equal(u.origin, BASE, 'istek yalnız yapılandırılmış depo kökenine gider');
    assert.equal(req.target, 'voltcad-cloud', 'her istek çıkış kapısı hedefi taşır');
    const body = req.body == null ? new Uint8Array(0) : typeof req.body === 'string' ? utf8(req.body) : req.body;
    const r = await app.handle({ method: req.method, path: u.pathname, query: u.search.slice(1), headers: req.headers, body, ip: '127.0.0.1' });
    const bytes = typeof r.body === 'string' ? utf8(r.body) : r.body;
    return { ok: r.status < 400, status: r.status, headers: { get: (n) => r.headers[n.toLowerCase()] ?? null }, json: async () => JSON.parse(fromUtf8(bytes)), arrayBuffer: async () => bytes.slice().buffer };
  };
  const sessionFor = (payload) => { const client = createCloudClient({ baseUrl: BASE, send, token: async () => tokenFor(payload) }); return { client, s: createCloudSession({ client }) }; };
  return { meta, blobs, sent, send, sessionFor, tokenFor };
}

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
  const team = { id: 'EKIP1', role: 'admin' };
  const A = W.sessionFor({ sub: 'mehmet', plan: 'team', team }).s;
  const B = W.sessionFor({ sub: 'elif', plan: 'team', team: { id: 'EKIP1' } }).s;
  await A.setup('mehmet uzun parola');
  await B.setup('elif uzun parola!');
  await A.refresh();
  const L = await A.listing();
  const elif = L.teamMembers.find((m) => m.userId === 'elif');
  assert.ok(elif?.pub);
  const tf = await A.createFolder({ kind: 'team', name: 'Şantiye 7', members: [] });
  await A.addMember(tf, { userId: 'elif', pub: elif.pub, role: 'editor' });
  const p = await A.saveNew({ folderId: tf, name: 'Kuvvetli Akım', bytes: utf8('ekip-çizimi') });
  await B.refresh();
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
  const free = W.sessionFor({ sub: 'mehmet', plan: 'free' }).s;
  await free.refresh();
  await free.unlock('mehmet uzun parola');
  assert.equal(free.boot.user.canWrite, false);
  assert.equal(fromUtf8((await free.download(p.projectId)).bytes), 'elif düzenledi');
  await assert.rejects(free.push({ projectId: p.projectId, baseRev: 2, bytes: utf8('x') }), (e) => e.status === 402);
});
