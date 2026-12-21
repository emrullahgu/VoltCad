// Eklenti mağazası istemcisi (src/store/client.js) ve kurulum geçmişi (src/store/history.js).
// Kabul (docs/arastirma/2026-12-13-dalga-4-plani.md §3.6 store-client-core) — sahte fetch ile:
//   304 yanıtı; boyut aşımı; SHA uyuşmazlığı; bozuk imza; yayımcı değişikliğinin ayrı onay istemesi; izin farkı hesabı;
//   kur → güncelle → geri al zinciri; iptal edilmiş sürüme geri dönüşün reddi; eski katalogla yeni kurulumun engellenmesi;
//   rıza yokken 0 istek.
// Ağ: gerçek egress-gate (src/privacy/egress.js) + sahte taşıma katmanı; böylece "0 istek" kapının arkasında sayılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as SC from '../src/store/client.js';
import * as H from '../src/store/history.js';
import * as T from '../src/store/trust.js';
import * as C from '../src/store/catalog.js';
import * as P from '../src/plugin-host.js';
import { createEgressGate, createConsentStore } from '../src/privacy/egress.js';

const NOW0 = Date.parse('2026-12-20T00:00:00Z');
const FUTURE = '2027-06-01T00:00:00Z';
const TS_EXP = '2026-12-27T00:00:00Z';
const CAT_EXP = '2027-01-14T00:00:00Z';
const NODE = [T.nodeVerifier(crypto)];
const BASE = 'https://magaza.ornek.test/katalog/';
const DL = 'https://indir.ornek.test/';
const ID = 'tr.ornek.sayac';
const APP = '0.9.0';
const codes = (r) => (r.errors || []).map((e) => e.code);

// ---------------------------------------------------------------- anahtarlar ve imza

function genKey(name) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const pub = P.bytesToBase64(new Uint8Array(raw));
  return { name, pub, keyid: C.catalogKeyId(pub), sign: (msg) => P.bytesToBase64(new Uint8Array(crypto.sign(null, Buffer.from(msg, 'utf8'), privateKey))) };
}
const KEYS = Object.fromEntries(['r1', 'r2', 'r3', 'r4', 'c1', 't1', 'p1', 'p2', 'p3'].map((n) => [n, genKey(n)]));

function makeRoot({ version = 1, root = ['r1', 'r2', 'r3'], rootT = 2 } = {}) {
  const names = [...new Set([...root, 'c1', 't1'])];
  return {
    schema: T.ROOT_SCHEMA, version, expires: FUTURE,
    keys: names.map((n) => ({ keyid: KEYS[n].keyid, publicKey: KEYS[n].pub, name: n })),
    roles: {
      root: { keyids: root.map((n) => KEYS[n].keyid), threshold: rootT },
      catalog: { keyids: [KEYS.c1.keyid], threshold: 1 },
      timestamp: { keyids: [KEYS.t1.keyid], threshold: 1 },
    },
  };
}
const signWith = (obj, msgFn, signers) => {
  const o = { ...obj };
  delete o.signatures;
  const msg = msgFn(o);
  return { ...o, signatures: signers.map((n) => ({ keyid: KEYS[n].keyid, sig: KEYS[n].sign(msg) })) };
};
const ROOT1 = signWith(makeRoot(), T.rootSigningMessage, ['r1', 'r2', 'r3']);

// ---------------------------------------------------------------- paketler

/** İmzalı tek dosyalık .js paketi. tamper: imzadan sonra kodu değiştir (bozuk imza). */
function makePackage({ id = ID, version, permissions = ['read-drawing', 'ui-panels'], network = [], key = 'p1', tamper = false }) {
  const manifest = { id, name: 'Örnek sayaç', version, apiVersion: 1, license: 'GPL-3.0-or-later', main: 'main.js', permissions };
  if (network.length) manifest.network = network;
  const code = `export const surum = '${version}';\n`;
  manifest.signature = { alg: 'ed25519', publicKey: KEYS[key].pub, value: KEYS[key].sign(P.signingPayload(manifest, code)) };
  const finalCode = tamper ? code.replace(version, version + '-x') : code;
  const bytes = P.utf8(P.buildJsPackage(manifest, finalCode));
  return { bytes, manifest, code: finalCode, sha256: P.sha256Hex(bytes), size: bytes.length, packageHash: P.packageHash(manifest, finalCode) };
}

const PKG_DEFS = {
  '1.0.0': { permissions: ['read-drawing', 'ui-panels'] },
  '1.1.0': { permissions: ['read-drawing', 'ui-panels', 'network'], network: ['https://api.ornek.test'] },
  '1.2.0': { permissions: ['read-drawing', 'ui-panels'] },
};
const PKGS = Object.fromEntries(Object.entries(PKG_DEFS).map(([v, d]) => [v, makePackage({ version: v, ...d })]));
const pkgUrl = (v, id = ID) => `${DL}${id}-${v}.js`;

function versionEntry(v, pkg, extra = {}) {
  const e = {
    version: v, apiVersion: 1, minAppVersion: '0.8.0', published: '2026-12-01T12:00:00Z',
    url: pkgUrl(v), size: pkg.size, sha256: pkg.sha256, packageHash: pkg.packageHash, permissions: [...pkg.manifest.permissions],
  };
  if (pkg.manifest.network) e.network = [...pkg.manifest.network];
  return { ...e, ...extra };
}

/** İmzalı katalog. publisher: 'tr.ornek' (p1) ya da 'tr.yeni' (p2, önek tr.ornek.sayac) */
function makeCatalog({ catalogVersion = 7, versions = ['1.0.0'], pkgs = PKGS, revocations = undefined, publisher = 'tr.ornek', expires = CAT_EXP, extraVersions = [] } = {}) {
  const pubs = {
    'tr.ornek': { id: 'tr.ornek', name: 'Örnek Yayımcı', prefixes: ['tr.ornek'], keys: [{ keyid: KEYS.p1.keyid, publicKey: KEYS.p1.pub }] },
    'tr.yeni': { id: 'tr.yeni', name: 'Yeni Yayımcı', prefixes: ['tr.ornek.sayac'], keys: [{ keyid: KEYS.p2.keyid, publicKey: KEYS.p2.pub }] },
  };
  const cat = {
    schema: C.CATALOG_SCHEMA, catalogVersion, generatedAt: '2026-12-14T09:00:00Z', expires,
    publishers: [pubs[publisher]],
    plugins: [{
      id: ID, publisher, name: 'Örnek sayaç', license: 'GPL-3.0-or-later', source: 'https://kod.ornek.test/sayac',
      versions: [...versions.map((v) => versionEntry(v, pkgs[v])), ...extraVersions],
    }],
  };
  if (revocations) cat.revocations = revocations;
  return signWith(cat, C.catalogSigningMessage, ['c1']);
}
function makeTs(cat, { version = 1, expires = TS_EXP } = {}) {
  return signWith({ schema: T.TIMESTAMP_SCHEMA, version, expires, catalog: { catalogVersion: cat.catalogVersion, digest: C.catalogDigest(cat) } }, T.timestampSigningMessage, ['t1']);
}

// ---------------------------------------------------------------- sahte sunucu + gerçek çıkış kapısı

function makeServer() {
  const files = new Map();
  const calls = [];
  let n = 0;
  const put = (url, body, extra = {}) => { files.set(url, { body: typeof body === 'string' ? P.utf8(body) : body, etag: `"e${++n}"`, ...extra }); };
  const transport = async (req) => {
    calls.push({ url: req.url, headers: { ...req.headers }, target: req.target, method: req.method, redirect: req.redirect });
    const f = files.get(req.url);
    if (!f) return new Response('yok', { status: 404 });
    if (f.status) return new Response([204, 304].includes(f.status) ? null : f.body, { status: f.status });
    const inm = req.headers['If-None-Match'];
    if (inm && inm === f.etag && !f.noEtag) return new Response(null, { status: 304, headers: { etag: f.etag } });
    const headers = {};
    if (!f.noEtag) headers.etag = f.etag;
    if (f.contentLength !== undefined) headers['content-length'] = String(f.contentLength);
    let body = f.body;
    if (f.stream) { const b = f.body; body = new ReadableStream({ start(c) { for (let i = 0; i < b.length; i += 64) c.enqueue(b.slice(i, i + 64)); c.close(); } }); }
    return new Response(body, { status: 200, headers });
  };
  return { files, calls, put, transport };
}

/** Depoyu (kök, timestamp, katalog, paketler) sunucuya koy */
function publish(server, { catalog, ts, roots = [], packages = PKGS }) {
  server.put(BASE + 'catalog.json', JSON.stringify(catalog));
  server.put(BASE + 'timestamp.json', JSON.stringify(ts));
  for (const r of roots) server.put(`${BASE}${r.version}.root.json`, JSON.stringify(r));
  for (const [v, p] of Object.entries(packages)) server.put(pkgUrl(v), p.bytes);
}

function setup({ enabled = true, consent = true, pinned = ROOT1, storage = SC.createMemoryStorage(), packages = SC.createMemoryPackageStore(), server = makeServer(), clock = { now: NOW0 }, gateConsent = createConsentStore() } = {}) {
  const gate = createEgressGate({ consent: gateConsent, transport: server.transport, ui: { askConsent: async () => false, preview: async () => true }, env: 'desktop', now: () => clock.now });
  const flags = { enabled };
  const client = SC.createStoreClient({ baseUrl: BASE, appVersion: APP, egress: gate, enabled: () => flags.enabled, storage, packages, pinned, verifiers: NODE, now: () => clock.now });
  const grant = (id) => gate.consent.grant(id, '', clock.now, gate.target(id).origins);
  if (consent) { grant(SC.STORE_TARGETS.catalog); grant(SC.STORE_TARGETS.packages); }
  return { gate, client, server, storage, packages, clock, flags, grant };
}

/** Katalog yenile + paket hedefi rızasını (kökenler genişlemiş olabilir) yeniden ver */
async function refreshAndGrant(env) {
  const r = await env.client.refresh();
  env.grant(SC.STORE_TARGETS.packages);
  return r;
}
const confirmAll = (plan) => ({ plan: plan.digest, permissions: true, publisher: true, downgrade: true });

// ---------------------------------------------------------------- rıza yokken 0 istek

test('rıza yokken 0 istek: denetim kapalı, katalog rızası yok, paket rızası yok, kök yok', async () => {
  const server = makeServer();
  const cat = makeCatalog();
  publish(server, { catalog: cat, ts: makeTs(cat) });

  const off = setup({ enabled: false, server });
  const r1 = await off.client.refresh();
  assert.equal(r1.code, 'E_DISABLED');
  assert.equal(r1.requests, 0);
  assert.equal(server.calls.length, 0);

  const noConsent = setup({ consent: false, server });
  const r2 = await noConsent.client.refresh();
  assert.equal(r2.code, 'E_NO_CONSENT');
  assert.equal(r2.target.id, SC.STORE_TARGETS.catalog);
  assert.equal(server.calls.length, 0);
  // kapı kendi başına da reddeder (ui.askConsent false): istemci kapıya bile gitmez, sayaç 0 kalır
  assert.equal(noConsent.client.status().requests, 0);

  const noRoot = setup({ pinned: null, server });
  const r3 = await noRoot.client.refresh();
  assert.equal(r3.code, 'E_NO_ROOT');
  assert.equal(server.calls.length, 0);

  // katalog rızası var, paket rızası yok: kurulum ağa çıkmadan reddedilir
  const env = setup({ server, consent: false });
  env.grant(SC.STORE_TARGETS.catalog);
  assert.ok((await env.client.refresh()).ok);
  const before = server.calls.length;
  const p = env.client.planInstall(ID);
  const r4 = await env.client.install(ID, { confirm: confirmAll(p) });
  assert.equal(r4.code, 'E_NO_CONSENT');
  assert.equal(r4.target.id, SC.STORE_TARGETS.packages);
  assert.ok(r4.target.origins.includes('https://indir.ornek.test'), 'paket hedefi katalogdaki paket kökenini içerir');
  assert.equal(server.calls.length, before);

  // denetim sonradan kapatılırsa kurulum da istek yapmaz
  env.grant(SC.STORE_TARGETS.packages);
  env.flags.enabled = false;
  const r5 = await env.client.install(ID, { confirm: confirmAll(p) });
  assert.equal(r5.code, 'E_DISABLED');
  assert.equal(server.calls.length, before);
});

test('istekler kapıdan geçer: hedef, GET, yönlendirme yok, no-cache; denetim kaydı', async () => {
  const server = makeServer();
  const cat = makeCatalog();
  publish(server, { catalog: cat, ts: makeTs(cat) });
  const entries = [];
  const gate = createEgressGate({ transport: server.transport, audit: { append: (e) => entries.push(e) }, ui: { askConsent: async () => false, preview: async () => true }, env: 'desktop' });
  const client = SC.createStoreClient({ baseUrl: BASE, appVersion: APP, egress: gate, enabled: () => true, pinned: ROOT1, verifiers: NODE, now: () => NOW0 });
  gate.consent.grant(SC.STORE_TARGETS.catalog, '', NOW0, gate.target(SC.STORE_TARGETS.catalog).origins);
  const r = await client.refresh();
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.equal(r.requests, 3); // 2.root.json (404), timestamp.json, catalog.json
  assert.deepEqual(server.calls.map((c) => c.url), [BASE + '2.root.json', BASE + 'timestamp.json', BASE + 'catalog.json']);
  for (const c of server.calls) {
    assert.equal(c.method, 'GET');
    assert.equal(c.redirect, 'error');
    assert.equal(c.target, SC.STORE_TARGETS.catalog);
    assert.equal(c.headers['Cache-Control'], 'no-cache');
  }
  assert.equal(entries.length, 3);
  assert.ok(entries.every((e) => e.result === 'sent' && e.size === 0));
});

// ---------------------------------------------------------------- 304

test('304: timestamp değişmediyse saklanan kopya yeniden doğrulanır, katalog indirilmez; süresi geçmişse reddedilir', async () => {
  const env = setup();
  const cat = makeCatalog();
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  const r1 = await env.client.refresh();
  assert.ok(r1.ok, JSON.stringify(r1.errors));
  assert.equal(r1.notModified, false);

  env.server.calls.length = 0;
  env.clock.now += 3600e3;
  const r2 = await env.client.refresh();
  assert.ok(r2.ok, JSON.stringify(r2.errors));
  assert.equal(r2.notModified, true);
  assert.equal(r2.requests, 2);
  const tsCall = env.server.calls.find((c) => c.url.endsWith('timestamp.json'));
  assert.equal(tsCall.headers['If-None-Match'], env.server.files.get(BASE + 'timestamp.json').etag);
  assert.ok(!env.server.calls.some((c) => c.url.endsWith('catalog.json')), 'katalog yeniden indirilmedi');
  assert.ok(env.client.status().fresh);

  // dondurma saldırısı: sunucu hep 304 der ama saklanan timestamp'ın süresi doldu → kabul edilmez
  env.clock.now = Date.parse(TS_EXP) + 1000;
  const r3 = await env.client.refresh();
  assert.equal(r3.ok, false);
  assert.ok(codes(r3).includes('E_EXPIRED'));
  assert.equal(env.client.status().fresh, false);
});

test('304 ama saklanan kopya yok → hata; timestamp değişince katalog yeniden indirilir', async () => {
  const env = setup();
  const cat = makeCatalog();
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  // sunucu koşulsuz isteğe de 304 dönerse (hatalı vekil) istemci saklanan kopya olmadan kabul etmez
  env.server.files.get(BASE + 'timestamp.json').status = 304;
  const r = await env.client.refresh();
  assert.equal(r.code, 'E_HTTP');
  delete env.server.files.get(BASE + 'timestamp.json').status;
  assert.ok((await env.client.refresh()).ok);
  const cat8 = makeCatalog({ catalogVersion: 8, versions: ['1.0.0', '1.1.0'] });
  publish(env.server, { catalog: cat8, ts: makeTs(cat8, { version: 2 }) });
  env.server.calls.length = 0;
  const r2 = await env.client.refresh();
  assert.ok(r2.ok, JSON.stringify(r2.errors));
  assert.equal(r2.catalogVersion, 8);
  assert.ok(env.server.calls.some((c) => c.url.endsWith('catalog.json')));
});

// ---------------------------------------------------------------- boyut aşımı

test('boyut aşımı: timestamp sınırı, paket Content-Length ve akışta fazla bayt reddedilir', async () => {
  const env = setup();
  const cat = makeCatalog();
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  env.server.put(BASE + 'timestamp.json', new Uint8Array(SC.STORE_LIMITS.timestampBytes + 1));
  const r1 = await env.client.refresh();
  assert.equal(r1.code, 'E_SIZE');

  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  assert.ok((await refreshAndGrant(env)).ok);
  const plan = env.client.planInstall(ID);
  // Content-Length katalogdaki boyuttan büyük: gövde okunmadan reddedilir
  const good = PKGS['1.0.0'];
  env.server.put(pkgUrl('1.0.0'), good.bytes, { contentLength: good.size + 10 });
  const r2 = await env.client.install(ID, { confirm: confirmAll(plan) });
  assert.equal(r2.code, 'E_SIZE');
  // Content-Length yok, akış katalogdakinden uzun: sınırda kesilir
  const longer = new Uint8Array(good.size + 100); longer.set(good.bytes);
  env.server.put(pkgUrl('1.0.0'), longer, { stream: true });
  const r3 = await env.client.install(ID, { confirm: confirmAll(plan) });
  assert.equal(r3.code, 'E_SIZE');
  // daha kısa paket de boyut hatası (checkPackageBytes)
  env.server.put(pkgUrl('1.0.0'), good.bytes.slice(0, good.size - 1));
  const r4 = await env.client.install(ID, { confirm: confirmAll(plan) });
  assert.equal(r4.code, 'E_SIZE');
  assert.equal(env.client.installed().length, 0);
});

test('readLimited: Content-Length, akış, arrayBuffer ve ham gövde', async () => {
  const b = new Uint8Array(100).fill(7);
  assert.equal((await SC.readLimited(new Response(b, { headers: { 'content-length': '100' } }), 99)).code, 'E_SIZE');
  assert.equal((await SC.readLimited(new Response(b), 100)).bytes.length, 100);
  assert.equal((await SC.readLimited({ arrayBuffer: async () => b.buffer }, 50)).code, 'E_SIZE');
  assert.equal((await SC.readLimited({ status: 200, headers: { 'Content-Length': '3' }, body: new Uint8Array([1, 2, 3]) }, 3)).bytes.length, 3);
  assert.equal((await SC.readLimited({ body: 'abc' }, 2)).code, 'E_SIZE');
  assert.equal(SC.getHeader({ headers: { ETag: '"x"' } }, 'etag'), '"x"');
  assert.deepEqual(SC.conditionalHeaders({ etag: '"a"', lastModified: 'Mon, 14 Dec 2026 09:00:00 GMT' }), { 'If-None-Match': '"a"', 'If-Modified-Since': 'Mon, 14 Dec 2026 09:00:00 GMT' });
  assert.deepEqual(SC.conditionalHeaders(null), {});
});

// ---------------------------------------------------------------- SHA ve imza

test('SHA uyuşmazlığı: aynı boyutta değiştirilmiş paket reddedilir', async () => {
  const env = setup();
  const cat = makeCatalog();
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  assert.ok((await refreshAndGrant(env)).ok);
  const bad = PKGS['1.0.0'].bytes.slice();
  bad[bad.length - 2] ^= 1;
  env.server.put(pkgUrl('1.0.0'), bad);
  const r = await env.client.install(ID, { confirm: confirmAll(env.client.planInstall(ID)) });
  assert.equal(r.code, 'E_HASH');
  assert.equal(env.client.installed().length, 0);
});

test('bozuk imza: katalog imzası, paket imzası (SHA katalogla tutsa bile) ve yayımcı dışı anahtar reddedilir', async () => {
  // katalog imzası bozuk → doğrulama eşiği tutmaz
  const env = setup();
  const cat = makeCatalog();
  const broken = structuredClone(cat);
  broken.signatures[0].sig = KEYS.c1.sign('başka ileti');
  publish(env.server, { catalog: broken, ts: makeTs(broken) });
  const r1 = await env.client.refresh();
  assert.ok(codes(r1).includes('E_THRESHOLD'), JSON.stringify(r1.errors));
  assert.equal(env.client.status().verified, false);

  // paket imzadan sonra değiştirilmiş; katalog bu bozuk paketin SHA'sını listeliyor (ele geçirilmiş yayın hattı)
  const tampered = makePackage({ version: '1.0.0', tamper: true });
  const env2 = setup();
  const cat2 = makeCatalog({ pkgs: { '1.0.0': tampered } });
  delete cat2.plugins[0].versions[0].packageHash; // packageHash olmasa da imza denetimi yakalar
  const cat2s = signWith(cat2, C.catalogSigningMessage, ['c1']);
  publish(env2.server, { catalog: cat2s, ts: makeTs(cat2s), packages: { '1.0.0': tampered } });
  assert.ok((await refreshAndGrant(env2)).ok);
  const r2 = await env2.client.install(ID, { confirm: confirmAll(env2.client.planInstall(ID)) });
  assert.equal(r2.code, 'E_SIGNATURE');

  // geçerli imza ama yayımcının katalogdaki anahtarı değil (p3)
  const foreign = makePackage({ version: '1.0.0', key: 'p3' });
  const env3 = setup();
  const cat3 = makeCatalog({ pkgs: { '1.0.0': foreign } });
  publish(env3.server, { catalog: cat3, ts: makeTs(cat3), packages: { '1.0.0': foreign } });
  assert.ok((await refreshAndGrant(env3)).ok);
  const r3 = await env3.client.install(ID, { confirm: confirmAll(env3.client.planInstall(ID)) });
  assert.equal(r3.code, 'E_SIGNER');
  assert.equal(env3.client.installed().length, 0);
});

// ---------------------------------------------------------------- izin farkı ve onaylar

test('izin farkı hesabı: eklenen / çıkan izinler, ağ kökenleri, yüksek risk, okuma + ağ birleşimi', () => {
  const d0 = H.permissionDiff(null, { permissions: ['read-drawing', 'ui-panels'] });
  assert.deepEqual(d0.added, ['read-drawing', 'ui-panels']);
  assert.equal(d0.escalated, true);
  assert.deepEqual(d0.highRisk, []);

  const d1 = H.permissionDiff({ permissions: ['read-drawing', 'ui-panels'] }, { permissions: ['ui-panels', 'read-drawing', 'network'], network: ['https://api.ornek.test'] });
  assert.deepEqual(d1.added, ['network']);
  assert.deepEqual(d1.removed, []);
  assert.deepEqual(d1.kept, ['read-drawing', 'ui-panels']);
  assert.deepEqual(d1.networkAdded, ['https://api.ornek.test']);
  assert.deepEqual(d1.highRisk, ['network']);
  assert.equal(d1.readAndNetwork, true);
  assert.equal(d1.escalated, true);

  // yalnız yeni ağ kökeni de genişlemedir
  const d2 = H.permissionDiff({ permissions: ['network'], network: ['https://a.test'] }, { permissions: ['network'], network: ['https://a.test', 'https://b.test'] });
  assert.deepEqual(d2.added, []);
  assert.deepEqual(d2.networkAdded, ['https://b.test']);
  assert.equal(d2.escalated, true);

  // daralma onay istemez
  const d3 = H.permissionDiff({ permissions: ['read-drawing', 'network'], network: ['https://a.test'] }, { permissions: ['read-drawing'] });
  assert.deepEqual(d3.removed, ['network']);
  assert.deepEqual(d3.networkRemoved, ['https://a.test']);
  assert.equal(d3.escalated, false);
});

test('onay: ilk kurulum izin onayı ister; onay plan özetine bağlıdır (katalog değişince eski onay geçmez)', async () => {
  const env = setup();
  const cat = makeCatalog();
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  assert.ok((await refreshAndGrant(env)).ok);
  const plan = env.client.planInstall(ID);
  assert.ok(plan.ok);
  assert.deepEqual(plan.requires, ['permissions']);
  assert.match(plan.digest, /^[0-9a-f]{64}$/);
  const calls = env.server.calls.length;
  const r1 = await env.client.install(ID);
  assert.equal(r1.code, 'E_CONFIRM');
  assert.deepEqual(r1.missing, ['permissions']);
  const r2 = await env.client.install(ID, { confirm: { plan: '0'.repeat(64), permissions: true } });
  assert.equal(r2.code, 'E_CONFIRM');
  assert.equal(env.server.calls.length, calls, 'onaysız istek yok');
  assert.deepEqual(SC.missingConfirmations(plan, { plan: plan.digest }), ['permissions']);
  assert.deepEqual(SC.missingConfirmations(plan, { plan: plan.digest, permissions: true }), []);
});

test('yayımcı değişikliği ayrı onay ister (izin onayı yetmez)', async () => {
  const env = setup();
  const cat = makeCatalog();
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  assert.ok((await refreshAndGrant(env)).ok);
  assert.ok((await env.client.install(ID, { confirm: confirmAll(env.client.planInstall(ID)) })).ok);

  // eklenti başka yayımcıya geçti (tr.yeni, anahtar p2); aynı izinlerle 1.2.0
  const p12 = makePackage({ version: '1.2.0', key: 'p2' });
  const cat8 = makeCatalog({ catalogVersion: 8, versions: ['1.2.0'], pkgs: { '1.2.0': p12 }, publisher: 'tr.yeni' });
  publish(env.server, { catalog: cat8, ts: makeTs(cat8, { version: 2 }), packages: { '1.2.0': p12 } });
  assert.ok((await refreshAndGrant(env)).ok);
  const ups = env.client.checkUpdates();
  assert.equal(ups.available.length, 1);
  assert.deepEqual(ups.available[0].requires, ['publisher']);
  const plan = env.client.planInstall(ID);
  assert.equal(plan.publisherChanged, true);
  assert.equal(plan.diff.escalated, false);
  const r1 = await env.client.update(ID, { confirm: { plan: plan.digest, permissions: true } });
  assert.equal(r1.code, 'E_CONFIRM');
  assert.deepEqual(r1.missing, ['publisher']);
  const r2 = await env.client.update(ID, { confirm: { plan: plan.digest, publisher: true } });
  assert.ok(r2.ok, JSON.stringify(r2.errors));
  assert.equal(r2.record.publisher, 'tr.yeni');
  assert.equal(r2.record.signerKeyId, KEYS.p2.keyid);
  // geri dönüş de (yayımcı yine değişiyor) ayrı onay ister
  const rb = env.client.planRollback(ID);
  assert.deepEqual(rb.requires, ['publisher']);
  assert.equal((await env.client.rollback(ID)).code, 'E_CONFIRM');
  assert.ok((await env.client.rollback(ID, { confirm: { plan: rb.digest, publisher: true } })).ok);
});

// ---------------------------------------------------------------- zincir

test('kur → güncelle → geri al zinciri (geri alma ağsız, yerel kopyadan)', async () => {
  const env = setup();
  const cat = makeCatalog({ versions: ['1.0.0'] });
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  assert.ok((await refreshAndGrant(env)).ok);
  const i1 = await env.client.install(ID, { confirm: confirmAll(env.client.planInstall(ID)) });
  assert.ok(i1.ok, JSON.stringify(i1.errors));
  assert.equal(i1.record.version, '1.0.0');
  assert.equal(i1.manifest.id, ID);
  assert.equal(i1.code, PKGS['1.0.0'].code);
  assert.equal((await env.client.install(ID, { confirm: confirmAll(env.client.planInstall(ID)) })).code, 'E_ALREADY');
  assert.equal((await env.client.update(ID)).code, 'E_NO_UPDATE');

  const cat8 = makeCatalog({ catalogVersion: 8, versions: ['1.0.0', '1.1.0'] });
  publish(env.server, { catalog: cat8, ts: makeTs(cat8, { version: 2 }) });
  assert.ok((await refreshAndGrant(env)).ok);
  const ups = env.client.checkUpdates();
  assert.deepEqual(ups.available.map((u) => [u.id, u.from, u.to]), [[ID, '1.0.0', '1.1.0']]);
  assert.equal(env.client.installed()[0].version, '1.0.0', 'otomatik güncelleme yok');
  const plan = env.client.planInstall(ID);
  assert.deepEqual(plan.requires, ['permissions']);
  assert.deepEqual(plan.diff.added, ['network']);
  assert.ok(plan.warnings.some((w) => w.code === 'W_READ_NETWORK'));
  const u = await env.client.update(ID, { confirm: { plan: plan.digest, permissions: true } });
  assert.ok(u.ok, JSON.stringify(u.errors));
  assert.equal(u.record.version, '1.1.0');
  assert.deepEqual(u.record.network, ['https://api.ornek.test']);

  // geri al: ağ isteği yapılmaz
  env.server.calls.length = 0;
  const rp = env.client.planRollback(ID);
  assert.ok(rp.ok);
  assert.equal(rp.target.version, '1.0.0');
  assert.deepEqual(rp.requires, [], 'izin daralıyor: onay gerekmez');
  const rb = await env.client.rollback(ID);
  assert.ok(rb.ok, JSON.stringify(rb.errors));
  assert.equal(rb.record.version, '1.0.0');
  assert.equal(rb.code, PKGS['1.0.0'].code);
  assert.equal(env.server.calls.length, 0);
  // ileri geri: önceki sürüm artık 1.1.0 (ağ izni genişliyor → onay)
  const fwd = env.client.planRollback(ID);
  assert.equal(fwd.target.version, '1.1.0');
  assert.deepEqual(fwd.requires, ['permissions']);

  const h = env.client.history();
  assert.deepEqual(h.log.map((e) => [e.action, e.from, e.to]), [['install', null, '1.0.0'], ['update', '1.0.0', '1.1.0'], ['rollback', '1.1.0', '1.0.0']]);
  // kalıcılık: yeni istemci aynı depodan okur, kurulu paketi ağsız açar
  const env2 = setup({ storage: env.storage, packages: env.packages, server: env.server, clock: env.clock });
  env.server.calls.length = 0;
  await env2.client.load();
  assert.equal(env2.client.status().fresh, true);
  const ri = await env2.client.readInstalled(ID);
  assert.ok(ri.ok);
  assert.equal(ri.record.version, '1.0.0');
  assert.equal(ri.revoked, null);
  assert.equal(env.server.calls.length, 0);
  // kaldır → geçmiş korunur, geri alınabilir
  assert.ok((await env2.client.remove(ID)).ok);
  assert.equal(env2.client.installed().length, 0);
  assert.equal(env2.client.planRollback(ID).target.version, '1.0.0');
});

test('iptal edilmiş sürüme geri dönüş reddedilir (sürüm ve anahtar iptali); kurulu iptal bildirilir', async () => {
  const env = setup();
  const cat = makeCatalog({ versions: ['1.0.0', '1.1.0'] });
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  assert.ok((await refreshAndGrant(env)).ok);
  assert.ok((await env.client.install(ID, { version: '1.0.0', confirm: confirmAll(env.client.planInstall(ID, { version: '1.0.0' })) })).ok);
  assert.ok((await env.client.update(ID, { confirm: confirmAll(env.client.planInstall(ID)) })).ok);

  // mağaza 1.0.0'ı iptal etti
  const cat8 = makeCatalog({ catalogVersion: 8, versions: ['1.0.0', '1.1.0'], revocations: { versions: [`${ID}@1.0.0`] } });
  publish(env.server, { catalog: cat8, ts: makeTs(cat8, { version: 2 }) });
  assert.ok((await refreshAndGrant(env)).ok);
  const rp = env.client.planRollback(ID);
  assert.equal(rp.ok, false);
  assert.deepEqual(codes(rp), ['E_REVOKED']);
  assert.equal(rp.revoked.kind, 'version');
  const rb = await env.client.rollback(ID);
  assert.equal(rb.code, 'E_REVOKED');
  assert.equal(env.client.installed()[0].version, '1.1.0');
  // iptal edilmiş sürüm açıkça istenerek de kurulamaz
  const pi = env.client.planInstall(ID, { version: '1.0.0' });
  assert.deepEqual(codes(pi), ['E_REVOKED']);
  // sonraki katalog iptali düşürse bile (liste yalnız büyür) geri dönüş reddedilir
  const cat9 = makeCatalog({ catalogVersion: 9, versions: ['1.0.0', '1.1.0'] });
  publish(env.server, { catalog: cat9, ts: makeTs(cat9, { version: 3 }) });
  assert.ok((await refreshAndGrant(env)).ok);
  assert.equal((await env.client.rollback(ID)).code, 'E_REVOKED');

  // anahtar iptali: yayımcı anahtarı p1 iptal → kurulu sürüm bildirilir, geri dönüş reddedilir
  const cat10 = makeCatalog({ catalogVersion: 10, versions: ['1.0.0', '1.1.0'], revocations: { keys: [KEYS.p1.keyid] } });
  publish(env.server, { catalog: cat10, ts: makeTs(cat10, { version: 4 }) });
  assert.ok((await refreshAndGrant(env)).ok);
  const ups = env.client.checkUpdates();
  assert.deepEqual(ups.revoked.map((x) => [x.id, x.version, x.revoked.kind]), [[ID, '1.1.0', 'key']]);
  const ri = await env.client.readInstalled(ID);
  assert.equal(ri.revoked.kind, 'key');
  assert.equal(P.decideLoad({ revoked: ri.revoked }).action, 'block');
});

test('history.planRollback: önceki sürüm yok, belirli sürüm, iptal edilmiş sürüm atlanıp başka sürüm seçilebilir', () => {
  const rec = (v, sha) => ({ id: ID, version: v, sha256: sha.repeat(64), publisher: 'tr.ornek', permissions: ['read-drawing'], signerKeyId: KEYS.p1.keyid });
  let h = H.emptyHistory();
  assert.deepEqual(codes(H.planRollback(h, ID)), ['E_NO_PREVIOUS']);
  h = H.recordInstall(h, rec('1.0.0', 'a'), { now: 1 });
  h = H.recordInstall(h, rec('1.1.0', 'b'), { now: 2 });
  h = H.recordInstall(h, rec('1.2.0', 'c'), { now: 3 });
  assert.deepEqual(H.previousVersions(h, ID).map((r) => r.version), ['1.1.0', '1.0.0']);
  const rev = { versions: [`${ID}@1.1.0`], keys: [] };
  assert.deepEqual(codes(H.planRollback(h, ID, { revocations: rev })), ['E_REVOKED']);
  const p = H.planRollback(h, ID, { revocations: rev, version: '1.0.0' });
  assert.ok(p.ok);
  assert.equal(p.target.version, '1.0.0');
  assert.deepEqual(codes(H.planRollback(h, ID, { version: '0.1.0' })), ['E_NOT_FOUND']);
  const h2 = H.recordRollback(h, ID, p.target, { now: 4 });
  assert.equal(H.installedRecord(h2, ID).version, '1.0.0');
  assert.deepEqual(H.previousVersions(h2, ID).map((r) => r.version), ['1.2.0', '1.1.0']);
  assert.throws(() => H.recordRollback(h2, ID, { version: '9.9.9', sha256: 'f'.repeat(64) }), TypeError);
  // girdi değişmedi (saf)
  assert.equal(H.installedRecord(h, ID).version, '1.2.0');
});

test('history: sınırlar, bozuk kayıt temizliği, kaldırma, başvurulan paketler', () => {
  let h = H.emptyHistory();
  for (let i = 0; i < 9; i++) h = H.recordInstall(h, { id: ID, version: `1.${i}.0`, sha256: String(i).repeat(64), publisher: 'tr.ornek' }, { now: i });
  assert.equal(H.previousVersions(h, ID).length, H.HISTORY_LIMITS.previous);
  assert.equal(H.referencedPackages(h).size, H.HISTORY_LIMITS.previous + 1);
  assert.throws(() => H.recordInstall(h, { id: ID, version: 'x', sha256: 'a', publisher: 'p' }), TypeError);
  const raw = JSON.parse(JSON.stringify(h));
  raw.installed['başka'] = { id: 'farklı', version: '1.0.0', sha256: 'a'.repeat(64), publisher: 'p' };
  raw.previous[ID].push({ bozuk: true });
  raw.log.push({ action: 'hack', id: ID });
  const n = H.normHistory(raw);
  assert.deepEqual(Object.keys(n.installed), [ID]);
  assert.equal(n.previous[ID].length, H.HISTORY_LIMITS.previous);
  assert.ok(n.log.every((e) => H.HISTORY_ACTIONS.includes(e.action)));
  assert.deepEqual(H.normHistory({ schema: 'başka' }), H.emptyHistory());
  const r = H.recordRemove(n, ID, { now: 99, keepHistory: false });
  assert.equal(H.installedRecord(r, ID), null);
  assert.deepEqual(H.previousVersions(r, ID), []);
  assert.equal(r.log.at(-1).action, 'remove');
  // eski sürüme kurulum "downgrade" olarak günlüğe düşer
  const d = H.recordInstall(n, { id: ID, version: '0.1.0', sha256: 'e'.repeat(64), publisher: 'tr.ornek' }, { now: 100 });
  assert.equal(d.log.at(-1).action, 'downgrade');
});

// ---------------------------------------------------------------- eski katalog

test('eski katalogla yeni kurulum engellenir: süre dolmuş, ağsız açılış (yalnız görüntüleme), geri sarma', async () => {
  const env = setup();
  const cat = makeCatalog({ versions: ['1.0.0', '1.1.0'] });
  publish(env.server, { catalog: cat, ts: makeTs(cat) });
  assert.ok((await refreshAndGrant(env)).ok);
  // timestamp süresi doldu; kurulum ağa çıkmadan reddedilir
  env.clock.now = Date.parse(TS_EXP) + 1;
  env.server.calls.length = 0;
  const r1 = await env.client.install(ID, { confirm: confirmAll(env.client.planInstall(ID)) });
  assert.equal(r1.code, 'E_STALE');
  assert.equal(env.server.calls.length, 0);
  assert.equal(env.client.checkUpdates().stale, true);

  // yeniden açılış (ağsız): katalog görüntülenir ama "stale"; kurulum yok
  const env2 = setup({ storage: env.storage, server: env.server, clock: env.clock });
  await env2.client.load();
  const st = env2.client.status();
  assert.equal(st.verified, true);
  assert.equal(st.fresh, false);
  assert.ok(st.errors.some((e) => e.code === 'E_EXPIRED'));
  assert.equal(env2.client.catalog().stale, true);
  assert.equal((await env2.client.install(ID, { confirm: confirmAll(env2.client.planInstall(ID)) })).code, 'E_STALE');
  assert.equal(env.server.calls.length, 0);

  // saldırgan eski (sürüm 6) katalogu yeni timestamp ile sunarsa geri sarma reddedilir
  env.clock.now = NOW0 + 1000;
  const env3 = setup({ server: makeServer(), clock: env.clock });
  const c7 = makeCatalog({ catalogVersion: 7 });
  publish(env3.server, { catalog: c7, ts: makeTs(c7, { version: 5 }) });
  assert.ok((await env3.client.refresh()).ok);
  const c6 = makeCatalog({ catalogVersion: 6, versions: ['1.0.0', '1.1.0'] });
  publish(env3.server, { catalog: c6, ts: makeTs(c6, { version: 6 }) });
  const r3 = await env3.client.refresh();
  assert.ok(codes(r3).includes('E_ROLLBACK'), JSON.stringify(r3.errors));
  assert.equal(env3.client.catalog().catalog.catalogVersion, 7, 'son geçerli katalog korunur');
});

test('güven durumu silinip eski katalog sunulsa bile kurulu eklentilerin katalogundan eski katalogla kurulum yok', async () => {
  const env = setup();
  const c9 = makeCatalog({ catalogVersion: 9, versions: ['1.0.0'] });
  publish(env.server, { catalog: c9, ts: makeTs(c9) });
  assert.ok((await refreshAndGrant(env)).ok);
  assert.ok((await env.client.install(ID, { confirm: confirmAll(env.client.planInstall(ID)) })).ok);
  // güven durumu ve önbellek kayboldu (geçmiş duruyor); sunucu eski katalog 8'i sunuyor
  const storage = SC.createMemoryStorage({ [SC.STORAGE_KEYS.history]: env.client.history() });
  const env2 = setup({ storage, server: env.server, clock: env.clock });
  const c8 = makeCatalog({ catalogVersion: 8, versions: ['1.0.0', '1.1.0'] });
  publish(env2.server, { catalog: c8, ts: makeTs(c8, { version: 1 }) });
  assert.ok((await refreshAndGrant(env2)).ok);
  const r = await env2.client.install(ID, { version: '1.1.0', confirm: confirmAll(env2.client.planInstall(ID, { version: '1.1.0' })) });
  assert.equal(r.code, 'E_STALE');
});

// ---------------------------------------------------------------- kök döndürme ve yapılandırma

test('kök zinciri: 2.root.json indirilir ve saklanır; sonraki yenileme 3.root.json ile başlar', async () => {
  const env = setup();
  const root2 = signWith(makeRoot({ version: 2, root: ['r2', 'r3', 'r4'] }), T.rootSigningMessage, ['r1', 'r2', 'r3', 'r4']);
  const cat = makeCatalog();
  publish(env.server, { catalog: cat, ts: makeTs(cat), roots: [root2] });
  const r = await env.client.refresh();
  assert.ok(r.ok, JSON.stringify(r.errors));
  const trust = await env.storage.get(SC.STORAGE_KEYS.trust);
  assert.equal(trust.root.version, 2);
  assert.equal(trust.state.rootVersion, 2);
  env.server.calls.length = 0;
  assert.ok((await env.client.refresh()).ok);
  assert.equal(env.server.calls[0].url, BASE + '3.root.json');
  // geçersiz kök (yalnız yeni anahtarlarla imzalı) zinciri durdurur
  const env2 = setup();
  const bad2 = signWith(makeRoot({ version: 2, root: ['r4'], rootT: 1 }), T.rootSigningMessage, ['r4']);
  publish(env2.server, { catalog: cat, ts: makeTs(cat), roots: [bad2] });
  const r2 = await env2.client.refresh();
  assert.ok(codes(r2).includes('E_THRESHOLD'));
});

test('yapılandırma: taban adres, uygulama sürümü ve çıkış kapısı zorunlu; hedef tanımları', () => {
  assert.equal(SC.normBaseUrl('https://ornek.test/a'), 'https://ornek.test/a/');
  assert.equal(SC.normBaseUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080/');
  assert.equal(SC.normBaseUrl('http://ornek.test/'), null);
  assert.equal(SC.normBaseUrl('https://u:p@ornek.test/'), null);
  assert.equal(SC.normBaseUrl('https://ornek.test/?x=1'), null);
  const gate = { send: async () => null };
  assert.throws(() => SC.createStoreClient({ baseUrl: 'ftp://x', appVersion: APP, egress: gate }), (e) => e.code === 'E_CONFIG');
  assert.throws(() => SC.createStoreClient({ baseUrl: BASE, appVersion: 'x', egress: gate }), (e) => e.code === 'E_CONFIG');
  assert.throws(() => SC.createStoreClient({ baseUrl: BASE, appVersion: APP }), (e) => e.code === 'E_CONFIG');
  const c = SC.catalogTargetSpec(BASE);
  assert.deepEqual(c.origins, ['https://magaza.ornek.test']);
  assert.equal(c.kind, 'store');
  const p = SC.packageTargetSpec(BASE, ['https://b.test/x.js', 'http://kotu.test/', 'https://a.test/y']);
  assert.deepEqual(p.origins, ['https://a.test', 'https://b.test', 'https://magaza.ornek.test']);
  // varsayılan: çevrimiçi denetim KAPALI
  const off = SC.createStoreClient({ baseUrl: BASE, appVersion: APP, egress: gate, pinned: ROOT1 });
  assert.equal(off.status().enabled, false);
});

test('uyumsuz ve ön sürümler seçilmez; açıkça istenen ön sürüm kurulabilir', async () => {
  const pre = makePackage({ version: '1.3.0-beta.1' });
  const big = makePackage({ version: '2.0.0' });
  const env = setup();
  const cat = makeCatalog({
    versions: ['1.0.0'],
    extraVersions: [
      { ...versionEntry('1.3.0-beta.1', pre), url: pkgUrl('1.3.0-beta.1') },
      { ...versionEntry('2.0.0', big), url: pkgUrl('2.0.0'), minAppVersion: '9.0.0' },
    ],
  });
  publish(env.server, { catalog: cat, ts: makeTs(cat), packages: { '1.0.0': PKGS['1.0.0'], '1.3.0-beta.1': pre, '2.0.0': big } });
  assert.ok((await refreshAndGrant(env)).ok);
  const p = env.client.planInstall(ID);
  assert.equal(p.version.version, '1.0.0');
  assert.deepEqual(p.rejected.map((r) => [r.version, r.reasons[0].code]).sort(), [['1.3.0-beta.1', 'prerelease'], ['2.0.0', 'min-app']]);
  assert.deepEqual(codes(env.client.planInstall(ID, { version: '2.0.0' })), ['E_INCOMPATIBLE']);
  assert.deepEqual(codes(env.client.planInstall('tr.ornek.yok')), ['E_NOT_FOUND']);
  const pp = env.client.planInstall(ID, { version: '1.3.0-beta.1' });
  assert.ok(pp.ok);
  const r = await env.client.install(ID, { version: '1.3.0-beta.1', confirm: confirmAll(pp) });
  assert.ok(r.ok, JSON.stringify(r.errors));
  // eski sürüm kurmak "downgrade" onayı ister
  const pd = env.client.planInstall(ID, { version: '1.0.0' });
  assert.deepEqual(pd.requires, ['downgrade']);
  assert.equal((await env.client.install(ID, { version: '1.0.0', confirm: { plan: pd.digest } })).code, 'E_CONFIRM');
  assert.ok((await env.client.install(ID, { version: '1.0.0', confirm: { plan: pd.digest, downgrade: true } })).ok);
});

test('kapı hatası (önizleme iptali) E_EGRESS olarak döner; ham yanıt biçimi (masaüstü taşıması) okunur', async () => {
  const server = makeServer();
  const cat = makeCatalog();
  publish(server, { catalog: cat, ts: makeTs(cat) });
  const gate = createEgressGate({ transport: server.transport, ui: { askConsent: async () => false, preview: async () => false }, env: 'desktop' });
  const client = SC.createStoreClient({ baseUrl: BASE, appVersion: APP, egress: gate, enabled: () => true, pinned: ROOT1, verifiers: NODE, now: () => NOW0 });
  gate.consent.grant(SC.STORE_TARGETS.catalog, '', NOW0, gate.target(SC.STORE_TARGETS.catalog).origins);
  const r = await client.refresh();
  assert.equal(r.code, 'E_EGRESS');
  assert.equal(r.egressCode, 'CANCELLED');
  assert.equal(server.calls.length, 0);

  // ham {status, headers, body} yanıtı (createDesktopTransport biçimi)
  const raw = {
    send: async (req) => {
      const f = server.files.get(req.url);
      return f ? { ok: true, status: 200, headers: { ETag: f.etag }, body: f.body } : { ok: false, status: 404, headers: {}, body: null };
    },
    hasConsent: () => true,
  };
  const c2 = SC.createStoreClient({ baseUrl: BASE, appVersion: APP, egress: raw, enabled: () => true, pinned: ROOT1, verifiers: NODE, now: () => NOW0 });
  const r2 = await c2.refresh();
  assert.ok(r2.ok, JSON.stringify(r2.errors));
});
