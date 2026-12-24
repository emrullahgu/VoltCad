import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createFsStore, createMemoryStore } from '../src/blobstore.js';
import { createS3Store, signV4, EMPTY_SHA256 } from '../src/s3.js';
import { createMetaStore } from '../src/meta.js';
import { readConfig, describeConfig } from '../src/config.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vc-storage-'));
const CREDS = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY' };

test('SigV4: AWS test takımı get-vanilla ve sorgu sıralaması', () => {
  const base = { method: 'GET', path: '/', headers: { host: 'example.amazonaws.com', 'x-amz-date': '20150830T123600Z' }, payloadHash: EMPTY_SHA256,
    region: 'us-east-1', service: 'service', date: '20150830T123600Z', ...CREDS };
  assert.match(signV4(base).authorization, /Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31$/);
  assert.match(signV4({ ...base, query: 'Param2=value2&Param1=value1' }).authorization, /Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500$/);
});

test('S3 deposu: imzalı PUT/GET/DELETE (sahte fetch, ağ yok)', async () => {
  const objects = new Map(), seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, init });
    const k = new URL(url).pathname;
    if (init.method === 'PUT') { objects.set(k, Buffer.from(init.body)); return { ok: true, status: 200 }; }
    if (init.method === 'GET') { const v = objects.get(k); return v ? { ok: true, status: 200, arrayBuffer: async () => v } : { ok: false, status: 404 }; }
    if (init.method === 'HEAD') return { ok: objects.has(k), status: objects.has(k) ? 200 : 404 };
    if (init.method === 'DELETE') { objects.delete(k); return { ok: true, status: 204 }; }
    return { ok: false, status: 400 };
  };
  const s3 = createS3Store({ endpoint: 'http://127.0.0.1:9000', bucket: 'vc', prefix: 'dev/', region: 'eu-central-1', ...CREDS, fetch: fakeFetch, now: () => new Date('2026-12-22T10:00:00Z') });
  await s3.put('p/abc/1', new Uint8Array([1, 2, 3]));
  assert.deepEqual([...(await s3.get('p/abc/1'))], [1, 2, 3]);
  assert.equal(await s3.has('p/abc/1'), true);
  const put = seen[0];
  assert.equal(put.url, 'http://127.0.0.1:9000/vc/dev/p/abc/1');
  assert.match(put.init.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/20261222\/eu-central-1\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/);
  assert.equal(put.init.headers['x-amz-content-sha256'], '039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81');
  assert.ok(!JSON.stringify(seen).includes(CREDS.secretAccessKey), 'gizli anahtar istekte görünmemeli');
  await s3.del('p/abc/1');
  assert.equal(await s3.get('p/abc/1'), null);
  await assert.rejects(s3.put('../x', new Uint8Array([1])), /anahtar/);
  assert.throws(() => createS3Store({ endpoint: 'http://ornek.com', bucket: 'b', ...CREDS }), /https/);
});

test('dosya sistemi deposu: atomik yazma, okuma, silme, kök dışı ret', async () => {
  const dir = tmp();
  const st = createFsStore(dir);
  await st.put('p/x/1', new Uint8Array([9, 8]));
  assert.deepEqual([...(await st.get('p/x/1'))], [9, 8]);
  assert.equal(fs.readdirSync(path.join(dir, 'p', 'x')).some((f) => f.endsWith('.tmp')), false);
  await st.del('p/x/1');
  assert.equal(await st.get('p/x/1'), null);
  await assert.rejects(st.put('../../etc', new Uint8Array([1])), /anahtar/);
  await assert.rejects(st.put('a/../b', new Uint8Array([1])), /anahtar/);
  const m = createMemoryStore();
  await m.put('a', new Uint8Array([1]));
  assert.equal(await m.has('a'), true);
});

test('üst veri: dosyaya kalıcı, yeniden yükleme, prototip kirliliği yok', async () => {
  const file = path.join(tmp(), 'meta.json');
  const a = await createMetaStore({ file });
  await a.tx((s) => { s.users.u1 = { keys: null }; });
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.users = JSON.parse('{"__proto__": {"polluted": true}, "u1": {"keys": null}}');
  fs.writeFileSync(file, JSON.stringify(raw));
  const b = await createMetaStore({ file });
  assert.ok(b.read().users.u1);
  assert.equal(({}).polluted, undefined);
  assert.equal(Object.getPrototypeOf(b.read().users), null);
  // hata fırlatan tx kalıcılaştırmaz, sonraki tx çalışır
  await assert.rejects(b.tx(() => { throw new Error('x'); }), /x/);
  assert.equal(await b.tx(() => 5), 5);
});

test('yapılandırma: ortamdan okunur, gizli değer özette maskeli', () => {
  const c = readConfig({ STORAGE_BACKEND: 's3', STORAGE_S3_ENDPOINT: 'https://s3.example', STORAGE_S3_BUCKET: 'b', STORAGE_S3_ACCESS_KEY_ID: 'AK', STORAGE_S3_SECRET_ACCESS_KEY: 'GIZLI',
    STORAGE_TOKEN_ISSUER: 'https://hesap.example', STORAGE_TOKEN_KEYS: '{"k":"x"}', STORAGE_CORS_ORIGINS: 'https://a, https://b', STORAGE_MAX_VERSIONS: '5' });
  assert.equal(c.backend, 's3');
  assert.deepEqual(c.corsOrigins, ['https://a', 'https://b']);
  assert.equal(c.limits.maxVersions, 5);
  assert.ok(!JSON.stringify(describeConfig(c)).includes('GIZLI'));
  assert.throws(() => readConfig({ STORAGE_TOKEN_KEYS: '{' }), /JSON/);
  assert.throws(() => readConfig({ STORAGE_BACKEND: 'ftp' }), /fs ya da s3/);
});

test('üst veri: yazma hatasında durum değişmez, dosya ve sonraki işlem sağlam', async () => {
  const file = path.join(tmp(), 'meta.json');
  let boom = false;
  const fsImpl = { ...fs.promises, rename: async (a, b) => { if (boom) throw Object.assign(new Error('disk dolu'), { code: 'ENOSPC' }); return fs.promises.rename(a, b); } };
  const m = await createMetaStore({ file, fsImpl });
  await m.tx((s) => { s.users.a = { keys: null }; });
  boom = true;
  await assert.rejects(m.tx((s) => { s.users.a.plan = 'x'; s.users.b = {}; }), /disk dolu/);
  assert.deepEqual(Object.keys(m.read().users), ['a']);
  assert.equal(m.read().users.a.plan, undefined);
  assert.ok(!fs.readdirSync(path.dirname(file)).some((f) => f.endsWith('.tmp')), 'geçici dosya kalmaz');
  boom = false;
  await m.tx((s) => { s.users.c = {}; });
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).users), ['a', 'c'], 'başarısız değişiklik sonradan da diske sızmaz');
  // yarıda fırlatan fn de iz bırakmaz
  await assert.rejects(m.tx((s) => { s.users.d = {}; throw new Error('yarıda'); }), /yarıda/);
  assert.equal(m.read().users.d, undefined);
});

test('üst veri: tanınmayan sürüm / biçim başlatmaz ve dosyaya dokunmaz; ilk yazmadan önce yedek alınır', async () => {
  const file = path.join(tmp(), 'meta.json');
  for (const text of ['{"v":2,"users":{"a":{}}}', '{"baska":1}', '[]', 'null', '{"v":1,"users":{}}', '{bozuk']) {
    fs.writeFileSync(file, text);
    await assert.rejects(createMetaStore({ file }), /başlatılmadı/);
    assert.equal(fs.readFileSync(file, 'utf8'), text);
  }
  const old = '{"v":1,"users":{"u":{"keys":null}},"folders":{},"projects":{},"shares":{}}';
  fs.writeFileSync(file, old);
  const m = await createMetaStore({ file });
  assert.equal(fs.existsSync(file + '.bak'), false);
  await m.tx((s) => { s.users.v = {}; });
  await m.tx((s) => { s.users.w = {}; });
  assert.equal(fs.readFileSync(file + '.bak', 'utf8'), old);
});
