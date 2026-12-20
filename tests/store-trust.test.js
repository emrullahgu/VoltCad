// Eklenti mağazası güven zinciri (src/store/trust.js, src/store/root-keys.js) ve plugin-host decideLoad iptal girdisi.
// Kabul (docs/arastirma/2026-12-13-dalga-4-plani.md §3.6 store-trust):
//   eşik altı imza reddedilir; süresi geçmiş katalog ya da timestamp kabul edilmez; catalogVersion geri sarması reddedilir;
//   kök döndürme zinciri geçerli ve geçersiz atlamalarda doğru karar verir; iptal edilen sürüm ve anahtar için decideLoad
//   "revoked" döner; WebCrypto, Node ve noble çapraz testleri geçer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as T from '../src/store/trust.js';
import * as K from '../src/store/root-keys.js';
import * as C from '../src/store/catalog.js';
import * as P from '../src/plugin-host.js';

const NOW = Date.parse('2026-12-20T00:00:00Z');
const FUTURE = '2027-06-01T00:00:00Z';
const PAST = '2026-12-19T00:00:00Z';
const NODE = [T.nodeVerifier(crypto)];
const WEB = [P.webcryptoVerify];
const NOBLE = [T.nobleVerify];
const codes = (r) => r.errors.map((e) => e.code);

// ---------------------------------------------------------------- yardımcılar (anahtar, imza, üst veri)

function genKey(name) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const pub = P.bytesToBase64(new Uint8Array(raw));
  return { name, pub, raw: new Uint8Array(raw), keyid: C.catalogKeyId(pub), sign: (msg) => P.bytesToBase64(new Uint8Array(crypto.sign(null, Buffer.from(msg, 'utf8'), privateKey))) };
}
const KEYS = Object.fromEntries(['r1', 'r2', 'r3', 'r4', 'r5', 'c1', 'c2', 't1', 't2', 'x'].map((n) => [n, genKey(n)]));

function makeRoot({ version = 1, expires = FUTURE, root = ['r1', 'r2', 'r3'], rootT = 2, catalog = ['c1'], catalogT = 1, timestamp = ['t1'], timestampT = 1 } = {}) {
  const names = [...new Set([...root, ...catalog, ...timestamp])];
  return {
    schema: T.ROOT_SCHEMA, version, expires,
    keys: names.map((n) => ({ keyid: KEYS[n].keyid, publicKey: KEYS[n].pub, name: n })),
    roles: {
      root: { keyids: root.map((n) => KEYS[n].keyid), threshold: rootT },
      catalog: { keyids: catalog.map((n) => KEYS[n].keyid), threshold: catalogT },
      timestamp: { keyids: timestamp.map((n) => KEYS[n].keyid), threshold: timestampT },
    },
  };
}
const signWith = (obj, msgFn, signers) => {
  const o = { ...obj };
  delete o.signatures;
  const msg = msgFn(o);
  return { ...o, signatures: signers.map((n) => ({ keyid: KEYS[n].keyid, sig: KEYS[n].sign(msg) })) };
};
const signRoot = (root, signers) => signWith(root, T.rootSigningMessage, signers);
const signTs = (ts, signers = ['t1']) => signWith(ts, T.timestampSigningMessage, signers);
const signCat = (cat, signers = ['c1']) => signWith(cat, C.catalogSigningMessage, signers);

const BASE_CAT = JSON.parse(fs.readFileSync(new URL('./fixtures/store-catalog/gecerli-katalog.json', import.meta.url), 'utf8'));
function makeCatalog({ catalogVersion = 7, expires = FUTURE, revocations = BASE_CAT.revocations, signers = ['c1'] } = {}) {
  const c = structuredClone(BASE_CAT);
  delete c.signatures;
  Object.assign(c, { catalogVersion, expires, revocations });
  return signCat(c, signers);
}
function makeTs(cat, { version = 1, expires = '2026-12-21T00:00:00Z', signers = ['t1'], catalogVersion = cat.catalogVersion, digest = C.catalogDigest(cat) } = {}) {
  return signTs({ schema: T.TIMESTAMP_SCHEMA, version, expires, catalog: { catalogVersion, digest } }, signers);
}
const ROOT1 = signRoot(makeRoot(), ['r1', 'r2', 'r3']);

// ---------------------------------------------------------------- yapı

test('validateRoot: geçerli kök; eşik, tanımsız anahtar, keyid uyuşmazlığı ve eksik rol reddedilir', () => {
  assert.ok(T.validateRoot(ROOT1).ok);
  const bad = (mut) => { const r = structuredClone(ROOT1); mut(r); return codes(T.validateRoot(r)); };
  assert.ok(bad((r) => { r.roles.root.threshold = 4; }).includes('E_THRESHOLD'));
  assert.ok(bad((r) => { r.roles.root.threshold = 0; }).includes('E_THRESHOLD'));
  assert.ok(bad((r) => { r.roles.catalog.keyids = [KEYS.x.keyid]; }).includes('E_KEY'));
  assert.ok(bad((r) => { r.keys[0].keyid = KEYS.x.keyid; }).includes('E_KEY'));
  assert.ok(bad((r) => { delete r.roles.timestamp; }).includes('E_REQUIRED'));
  assert.ok(bad((r) => { r.schema = 'x'; }).includes('E_SCHEMA'));
  assert.ok(bad((r) => { r.version = 1.5; }).length);
  assert.ok(bad((r) => { r.signatures.push({ ...r.signatures[0] }); }).includes('E_DUP'));
});

test('imza iletileri alan ayırıcı önekli: kök imzası timestamp olarak geçmez', async () => {
  const ts = makeTs(makeCatalog());
  assert.ok(T.timestampSigningMessage(ts).startsWith('VOLTCAD-TIMESTAMP-v1\n'));
  assert.ok(T.rootSigningMessage(ROOT1).startsWith('VOLTCAD-ROOT-v1\n'));
  // aynı içerik, kök önekiyle imzalanırsa timestamp doğrulaması tutmaz
  const u = { ...ts }; delete u.signatures;
  const forged = { ...u, signatures: [{ keyid: KEYS.t1.keyid, sig: KEYS.t1.sign(T.ROOT_SIGNING_PREFIX + P.canonicalJson(u)) }] };
  const r = await T.verifyTimestamp(forged, { root: ROOT1, now: NOW, verifiers: NODE });
  assert.deepEqual(codes(r), ['E_THRESHOLD']);
});

// ---------------------------------------------------------------- eşik

test('eşik altı imza reddedilir (kök 2/3, katalog, timestamp)', async () => {
  const one = signRoot(makeRoot(), ['r1']);
  assert.deepEqual(codes(await T.verifyInitialRoot(one, { now: NOW, verifiers: NODE })), ['E_THRESHOLD']);
  assert.ok((await T.verifyInitialRoot(signRoot(makeRoot(), ['r1', 'r3']), { now: NOW, verifiers: NODE })).ok);

  const root22 = signRoot(makeRoot({ catalog: ['c1', 'c2'], catalogT: 2, timestamp: ['t1', 't2'], timestampT: 2 }), ['r1', 'r2']);
  const cat1 = makeCatalog({ signers: ['c1'] });
  const r1 = await T.verifyCatalog(cat1, { root: root22, requireTimestamp: false, now: NOW, verifiers: NODE });
  assert.deepEqual(codes(r1), ['E_THRESHOLD']);
  assert.match(r1.errors[0].message, /1\/2/);
  assert.ok((await T.verifyCatalog(makeCatalog({ signers: ['c1', 'c2'] }), { root: root22, requireTimestamp: false, now: NOW, verifiers: NODE })).ok);

  const ts1 = makeTs(cat1, { signers: ['t1'] });
  assert.deepEqual(codes(await T.verifyTimestamp(ts1, { root: root22, now: NOW, verifiers: NODE })), ['E_THRESHOLD']);
});

test('checkThreshold: rol dışı anahtar, aynı anahtarın ikinci imzası ve bozuk imza sayılmaz', async () => {
  const root = makeRoot();
  const v = T.validateRoot(signRoot(root, ['r1']));
  const msg = T.rootSigningMessage(root);
  const sigs = [
    { keyid: KEYS.r1.keyid, sig: KEYS.r1.sign(msg) },
    { keyid: KEYS.r1.keyid, sig: KEYS.r1.sign(msg) }, // yineleme
    { keyid: KEYS.c1.keyid, sig: KEYS.c1.sign(msg) }, // anahtar tanımlı ama root rolünde değil
    { keyid: KEYS.r2.keyid, sig: KEYS.r2.sign(msg + 'x') }, // yanlış ileti
  ];
  const r = await T.checkThreshold(msg, sigs, root.roles.root, v.keys, NODE);
  assert.equal(r.ok, false);
  assert.equal(r.count, 1);
  assert.deepEqual(r.valid, [KEYS.r1.keyid]);
  assert.deepEqual(r.invalid, [KEYS.r2.keyid]);
});

test('doğrulayıcı yoksa imza sayılmaz: E_UNVERIFIABLE', async () => {
  const none = await T.verifyInitialRoot(ROOT1, { now: NOW, verifiers: [] });
  assert.deepEqual(codes(none), ['E_UNVERIFIABLE']);
  const throwing = [async () => { throw Object.assign(new Error('yok'), { unsupported: true }); }];
  assert.deepEqual(codes(await T.verifyInitialRoot(ROOT1, { now: NOW, verifiers: throwing })), ['E_UNVERIFIABLE']);
  assert.equal(await T.verifyEd25519(new Uint8Array(1), new Uint8Array(64), new Uint8Array(32), []), null);
});

// ---------------------------------------------------------------- süre

test('süresi geçmiş katalog, timestamp ve kök kabul edilmez', async () => {
  const cat = makeCatalog({ expires: PAST });
  const ts = makeTs(cat);
  const rc = await T.verifyCatalog(cat, { root: ROOT1, timestamp: ts, now: NOW, verifiers: NODE });
  assert.deepEqual(codes(rc), ['E_EXPIRED']);

  const cat2 = makeCatalog();
  const tsOld = makeTs(cat2, { expires: PAST });
  assert.deepEqual(codes(await T.verifyTimestamp(tsOld, { root: ROOT1, now: NOW, verifiers: NODE })), ['E_EXPIRED']);
  // tam sınır: now == expires süresi geçmiş sayılır
  assert.ok(T.isExpired('2026-12-20T00:00:00Z', NOW));
  assert.ok(!T.isExpired('2026-12-20T00:00:01Z', NOW));
  assert.ok(T.isExpired('bozuk', NOW));

  const oldRoot = signRoot(makeRoot({ expires: PAST }), ['r1', 'r2']);
  assert.deepEqual(codes(await T.verifyInitialRoot(oldRoot, { now: NOW, verifiers: NODE })), ['E_EXPIRED']);
  assert.ok((await T.verifyInitialRoot(oldRoot, { now: NOW, verifiers: NODE, checkExpiry: false })).ok);
  const full = await T.verifyRepository({ trustedRoot: ROOT1, timestamp: tsOld, catalog: cat2, now: NOW, verifiers: NODE });
  assert.deepEqual(codes(full), ['E_EXPIRED']);
  assert.equal(full.errors[0].path, 'timestamp.expires');
});

// ---------------------------------------------------------------- geri sarma

test('catalogVersion geri sarması reddedilir (timestamp ve katalog üzerinden); aynı sürümde farklı içerik çataldır', async () => {
  const state = { timestampVersion: 5, catalogVersion: 8, catalogDigest: 'a'.repeat(64) };
  const cat7 = makeCatalog({ catalogVersion: 7 });
  // timestamp yeni (6) ama eski katalogu gösteriyor
  const ts = makeTs(cat7, { version: 6 });
  const r = await T.verifyTimestamp(ts, { root: ROOT1, state, now: NOW, verifiers: NODE });
  assert.deepEqual(codes(r), ['E_ROLLBACK']);
  assert.equal(r.errors[0].path, '$.catalog.catalogVersion');
  // katalog doğrudan (timestamp'sız kip) eski sürümle gelirse
  const rc = await T.verifyCatalog(cat7, { root: ROOT1, requireTimestamp: false, state, now: NOW, verifiers: NODE });
  assert.deepEqual(codes(rc), ['E_ROLLBACK']);
  // timestamp sürümü geri sarıyor
  const cat9 = makeCatalog({ catalogVersion: 9 });
  assert.deepEqual(codes(await T.verifyTimestamp(makeTs(cat9, { version: 4 }), { root: ROOT1, state, now: NOW, verifiers: NODE })), ['E_ROLLBACK']);
  // çatal: aynı sürüm, farklı özet
  const cat8 = makeCatalog({ catalogVersion: 8 });
  const rf = await T.verifyCatalog(cat8, { root: ROOT1, requireTimestamp: false, state, now: NOW, verifiers: NODE });
  assert.deepEqual(codes(rf), ['E_FORK']);
  // aynı sürüm, aynı özet: kabul (yenileme yok)
  assert.ok((await T.verifyCatalog(cat8, { root: ROOT1, requireTimestamp: false, state: { catalogVersion: 8, catalogDigest: C.catalogDigest(cat8) }, now: NOW, verifiers: NODE })).ok);
  // uçtan uca: durum ilerler, eski katalog sonra reddedilir
  const ok = await T.verifyRepository({ trustedRoot: ROOT1, timestamp: makeTs(cat9, { version: 6 }), catalog: cat9, state, now: NOW, verifiers: NODE });
  assert.ok(ok.ok, JSON.stringify(ok.errors));
  assert.equal(ok.state.catalogVersion, 9);
  assert.equal(ok.state.timestampVersion, 6);
  const back = await T.verifyRepository({ trustedRoot: ROOT1, timestamp: makeTs(cat7, { version: 7 }), catalog: cat7, state: ok.state, now: NOW, verifiers: NODE });
  assert.deepEqual(codes(back), ['E_ROLLBACK']);
  assert.deepEqual(back.state, ok.state, 'hata durumunda durum (değer olarak) değişmez');
});

test('katalog timestamp ile eşleşmeli: özet ve sürüm; timestamp zorunlu', async () => {
  const cat = makeCatalog();
  const other = makeCatalog({ catalogVersion: 7, revocations: { versions: [], keys: [] } });
  assert.deepEqual(codes(await T.verifyCatalog(other, { root: ROOT1, timestamp: makeTs(cat), now: NOW, verifiers: NODE })), ['E_DIGEST']);
  const tsWrongVer = makeTs(cat, { catalogVersion: 8 });
  assert.ok(codes(await T.verifyCatalog(cat, { root: ROOT1, timestamp: tsWrongVer, now: NOW, verifiers: NODE })).includes('E_VERSION_MISMATCH'));
  assert.deepEqual(codes(await T.verifyCatalog(cat, { root: ROOT1, now: NOW, verifiers: NODE })), ['E_REQUIRED']);
  // imzasız katalog yapı aşamasında reddedilir
  const unsigned = structuredClone(cat); delete unsigned.signatures;
  assert.deepEqual(codes(await T.verifyCatalog(unsigned, { root: ROOT1, requireTimestamp: false, now: NOW, verifiers: NODE })), ['E_REQUIRED']);
  // kurcalanmış katalog (imzadan sonra değişti)
  const tampered = structuredClone(cat); tampered.plugins[0].versions[1].sha256 = 'b'.repeat(64);
  assert.deepEqual(codes(await T.verifyCatalog(tampered, { root: ROOT1, requireTimestamp: false, now: NOW, verifiers: NODE })), ['E_THRESHOLD']);
});

// ---------------------------------------------------------------- kök döndürme

test('kök döndürme zinciri: geçerli 1→2→3, atlama, yalnız yeni ya da yalnız eski anahtarlar, geri sarma', async () => {
  // 2: root anahtarları r1,r2,r3 → r2,r3,r4 (eski 2/3 + yeni 2/3 imzalar); katalog anahtarı c1 → c2
  const root2 = signRoot(makeRoot({ version: 2, root: ['r2', 'r3', 'r4'], catalog: ['c2'] }), ['r2', 'r3', 'r4']);
  // 3: r3,r4,r5; eski kökten r3+r4, yeni kökten r4+r5
  const root3 = signRoot(makeRoot({ version: 3, root: ['r3', 'r4', 'r5'], catalog: ['c2'] }), ['r3', 'r4', 'r5']);
  const ok = await T.updateRootChain(ROOT1, [root2, root3], { now: NOW, verifiers: NODE });
  assert.ok(ok.ok, JSON.stringify(ok.errors));
  assert.equal(ok.root.version, 3);
  assert.equal(ok.steps, 2);
  assert.deepEqual(ok.rotated, { catalog: true, timestamp: false });

  // atlama 1 → 3: imzalara bakılmadan sürüm denetimi reddeder
  const skip = await T.updateRootChain(ROOT1, [root3], { now: NOW, verifiers: NODE });
  assert.deepEqual(codes(skip), ['E_ROOT_VERSION']);
  assert.equal(skip.root, ROOT1);
  assert.equal(skip.errors[0].path, 'chain[0].version');

  // yalnız yeni anahtarlarla imzalı 2 (eski kökün 2/3 eşiği tutmaz) → red
  const onlyNew = signRoot(makeRoot({ version: 2, root: ['r4', 'r5', 'x'] }), ['r4', 'r5', 'x']);
  const rn = await T.updateRootChain(ROOT1, [onlyNew], { now: NOW, verifiers: NODE });
  assert.deepEqual(codes(rn), ['E_THRESHOLD']);
  assert.match(rn.errors[0].message, /0\/2/);

  // yalnız eski anahtarlarla imzalı 2 (yeni kökün kendi eşiği tutmaz) → red
  const onlyOld = signRoot(makeRoot({ version: 2, root: ['r4', 'r5', 'x'] }), ['r1', 'r2', 'r3']);
  assert.deepEqual(codes(await T.updateRootChain(ROOT1, [onlyOld], { now: NOW, verifiers: NODE })), ['E_THRESHOLD']);

  // geri sarma / aynı sürüm
  assert.deepEqual(codes(await T.updateRoot(root2, ROOT1, { verifiers: NODE })), ['E_ROLLBACK']);
  assert.deepEqual(codes(await T.updateRoot(ROOT1, ROOT1, { verifiers: NODE })), ['E_ROLLBACK']);

  // zincirde bozuk ikinci adım: ilk adım kazanılır, hata ikinci adımda
  const bad3 = structuredClone(root3); bad3.expires = '2028-01-01T00:00:00Z'; // imzadan sonra değişti
  const part = await T.updateRootChain(ROOT1, [root2, bad3], { now: NOW, verifiers: NODE });
  assert.equal(part.ok, false);
  assert.equal(part.root.version, 2);
  assert.equal(part.errors[0].path, 'chain[1].signatures');

  // ara kökün süresi geçmiş olabilir, yalnız son kökünki denetlenir (TUF §5.3.10)
  const root2old = signRoot(makeRoot({ version: 2, expires: PAST }), ['r1', 'r2', 'r3']);
  const root3b = signRoot(makeRoot({ version: 3 }), ['r1', 'r2', 'r3']);
  assert.ok((await T.updateRootChain(ROOT1, [root2old, root3b], { now: NOW, verifiers: NODE })).ok);
  assert.deepEqual(codes(await T.updateRootChain(ROOT1, [root2old], { now: NOW, verifiers: NODE })), ['E_EXPIRED']);
});

test('anahtar döndürmede geri sarma durumu sıfırlanır, iptaller korunur (TUF §5.3.11)', async () => {
  const root2 = signRoot(makeRoot({ version: 2, timestamp: ['t2'] }), ['r1', 'r2', 'r3']);
  const cat = makeCatalog({ catalogVersion: 3, revocations: { versions: [], keys: [] } });
  const ts = signTs({ schema: T.TIMESTAMP_SCHEMA, version: 1, expires: '2026-12-21T00:00:00Z', catalog: { catalogVersion: 3, digest: C.catalogDigest(cat) } }, ['t2']);
  const state = { timestampVersion: 999, catalogVersion: 999, catalogDigest: 'f'.repeat(64), revocations: { versions: ['tr.ornek.sayac@1.0.0'], keys: [] } };
  // döndürme olmadan: ileri sarılmış durum yüzünden red
  assert.ok(codes(await T.verifyRepository({ trustedRoot: root2, timestamp: ts, catalog: cat, state, now: NOW, verifiers: NODE })).includes('E_ROLLBACK'));
  // döndürme zinciriyle: kabul, durum yeni değerlerle; iptal korunur
  const r = await T.verifyRepository({ trustedRoot: ROOT1, rootChain: [root2], timestamp: ts, catalog: cat, state, now: NOW, verifiers: NODE });
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.deepEqual(r.rotated, { catalog: false, timestamp: true });
  assert.equal(r.state.timestampVersion, 1);
  assert.equal(r.state.catalogVersion, 3);
  assert.equal(r.state.rootVersion, 2);
  assert.deepEqual(r.state.revocations.versions, ['tr.ornek.sayac@1.0.0']);
});

test('döndürme sıfırlaması dönen durumda: kısmi çalıştırmadan sonra kök ve durum birlikte saklanınca kilitlenme olmaz (TUF §5.3.11)', async () => {
  // t1 sızdı, saldırgan timestamp sürümünü ileri sardı; kök v2 timestamp anahtarını t2'ye döndürür
  const root2 = signRoot(makeRoot({ version: 2, timestamp: ['t2'] }), ['r1', 'r2', 'r3']);
  const cat = makeCatalog({ catalogVersion: 3, revocations: { versions: [], keys: [] } });
  const tsOld = makeTs(cat, { version: 2, expires: PAST, signers: ['t2'] });
  const tsNew = makeTs(cat, { version: 2, signers: ['t2'] });
  const leaked = { timestampVersion: 1000000, catalogVersion: 1000000, catalogDigest: 'e'.repeat(64), revocations: { versions: ['tr.ornek.sayac@1.0.0'], keys: [] } };
  // 1. çalıştırma: kök zinciri geçer, timestamp süresi geçmiş → hata; ama dönen durum sıfırlanmış ve kök v2'yi gösterir
  const r1 = await T.verifyRepository({ trustedRoot: ROOT1, rootChain: [root2], timestamp: tsOld, catalog: cat, state: leaked, now: NOW, verifiers: NODE });
  assert.equal(r1.ok, false);
  assert.deepEqual(codes(r1), ['E_EXPIRED']);
  assert.equal(r1.root.version, 2);
  assert.deepEqual(r1.rotated, { catalog: false, timestamp: true });
  assert.equal(r1.state.rootVersion, 2);
  assert.equal(r1.state.timestampVersion, undefined);
  assert.equal(r1.state.catalogVersion, undefined);
  assert.equal(r1.state.catalogDigest, undefined);
  assert.deepEqual(r1.state.revocations, leaked.revocations, 'iptaller korunur');
  assert.deepEqual(r1.state.roleKeys, T.roleFingerprint(root2));
  // 2. çalıştırma: kök ve durum birlikte saklandı → geçerli t2 timestamp'ı kabul edilir
  const r2 = await T.verifyRepository({ trustedRoot: r1.root, timestamp: tsNew, catalog: cat, state: r1.state, now: NOW, verifiers: NODE });
  assert.ok(r2.ok, JSON.stringify(r2.errors));
  assert.equal(r2.state.timestampVersion, 2);
  // yalnız kök saklanıp durum eski kaldıysa (roleKeys v1 parmak izi): döndürme parmak iziyle yine görülür
  const staleState = { ...leaked, roleKeys: T.roleFingerprint(ROOT1) };
  const r3 = await T.verifyRepository({ trustedRoot: root2, timestamp: tsNew, catalog: cat, state: staleState, now: NOW, verifiers: NODE });
  assert.ok(r3.ok, JSON.stringify(r3.errors));
  assert.deepEqual(r3.rotated, { catalog: false, timestamp: true });
  // döndürme yoksa ileri sarılmış durum korunur (sıfırlama yalnız döndürmede)
  const r4 = await T.verifyRepository({ trustedRoot: root2, timestamp: tsNew, catalog: cat, state: { ...leaked, roleKeys: T.roleFingerprint(root2) }, now: NOW, verifiers: NODE });
  assert.ok(codes(r4).includes('E_ROLLBACK'));
  assert.equal(r4.state.timestampVersion, 1000000);
  // geçersiz güvenilen kök: durum aynen döner
  const r5 = await T.verifyRepository({ trustedRoot: null, timestamp: tsNew, catalog: cat, state: leaked, now: NOW, verifiers: NODE });
  assert.equal(r5.state, leaked);
});

test('küçük mertebeli (small-order) genel anahtarlar kökte reddedilir; doğrulayıcılar arası farkı kapatır', async () => {
  const hex = (h) => new Uint8Array(Buffer.from(h, 'hex'));
  const small = [
    '0100000000000000000000000000000000000000000000000000000000000000', // özdeş (mertebe 1)
    'ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', // mertebe 2
    '0000000000000000000000000000000000000000000000000000000000000000', // mertebe 4
    '0000000000000000000000000000000000000000000000000000000000000080', // mertebe 4 (x işareti)
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05', // mertebe 8
    '26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a',
    'c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa',
    'edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', // y = p (kanonik olmayan 0)
    'eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f', // y = p + 1 (kanonik olmayan 1)
    '0100000000000000000000000000000000000000000000000000000000000080', // özdeş, x işareti
  ];
  const ed = await import('@noble/ed25519');
  for (const h of small) {
    assert.ok(T.isSmallOrderKey(hex(h)), h);
    let pt = null;
    try { pt = ed.Point.fromBytes(hex(h), true); } catch { pt = null; }
    if (pt) assert.ok(pt.isSmallOrder(), `noble de küçük mertebe: ${h}`);
  }
  for (const k of Object.values(KEYS)) assert.equal(T.isSmallOrderKey(k.raw), false, 'gerçek anahtarlar etkilenmez');
  // önceki davranışın kanıtı: özdeş anahtar + (R = özdeş, S = 0) her iletiyi WebCrypto ve Node'da geçirir, noble'da geçirmez
  const A = hex(small[0]);
  const forged = new Uint8Array(64); forged[0] = 1;
  const msg = new TextEncoder().encode('sahte katalog');
  assert.equal(await T.nobleVerify(msg, forged, A), false);
  // kök bu anahtarı catalog rolüne koyarsa yapı denetimi E_KEY ile reddeder
  const pub = P.bytesToBase64(A);
  const bad = makeRoot();
  bad.keys.push({ keyid: C.catalogKeyId(pub), publicKey: pub, name: 'zayif' });
  bad.roles.catalog = { keyids: [C.catalogKeyId(pub)], threshold: 1 };
  const v = T.validateRoot(signRoot(bad, ['r1', 'r2', 'r3']));
  assert.equal(v.ok, false);
  assert.ok(v.errors.some((e) => e.code === 'E_KEY' && e.path === `$.keys[${bad.keys.length - 1}].publicKey`), JSON.stringify(v.errors));
  // dolayısıyla bu anahtarla "imzalanmış" katalog hiçbir ortamda kabul edilmez
  assert.equal((await T.verifyInitialRoot(signRoot(bad, ['r1', 'r2', 'r3']), { now: NOW, verifiers: NODE })).ok, false);
});

// ---------------------------------------------------------------- iptal

test('iptal: birleştirme yalnız büyür; revocationStatus sürüm ve anahtar için', async () => {
  const pubKey = BASE_CAT.publishers[0].keys[0];
  const cat = makeCatalog({ revocations: { versions: ['tr.ornek.sayac@0.8.0'], keys: [pubKey.keyid] } });
  const v = await T.verifyRepository({ trustedRoot: ROOT1, timestamp: makeTs(cat), catalog: cat, now: NOW, verifiers: NODE });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepEqual(v.state.revocations, { versions: ['tr.ornek.sayac@0.8.0'], keys: [pubKey.keyid] });
  // sonraki katalog iptal listesinden düşürse bile iptal sürer
  const cat2 = makeCatalog({ catalogVersion: 8, revocations: { versions: [], keys: [] } });
  const v2 = await T.verifyRepository({ trustedRoot: ROOT1, timestamp: makeTs(cat2, { version: 2 }), catalog: cat2, state: v.state, now: NOW, verifiers: NODE });
  assert.ok(v2.ok, JSON.stringify(v2.errors));
  assert.deepEqual(v2.state.revocations.versions, ['tr.ornek.sayac@0.8.0']);
  assert.deepEqual(v2.state.revocations.keys, [pubKey.keyid]);

  const rs = v2.state.revocations;
  assert.equal(T.revocationStatus(rs, { id: 'tr.ornek.sayac', version: '1.0.0' }), null);
  assert.equal(T.revocationStatus(rs, { id: 'tr.ornek.sayac', version: '0.8.0' }).kind, 'version');
  assert.equal(T.revocationStatus(rs, { id: 'tr.ornek.sayac', version: '1.0.0', signerPublicKey: pubKey.publicKey }).kind, 'key');
  assert.equal(T.revocationStatus(rs, { id: 'tr.ornek.sayac', version: '1.0.0', signerKeyId: pubKey.keyid }).key, pubKey.keyid);
  // katalog index'i de kabul edilir (Set'ler)
  assert.equal(T.revocationStatus(v.index, { id: 'tr.ornek.sayac', version: '0.8.0' }).kind, 'version');
  // bozuk girdiler atılır
  assert.deepEqual(T.mergeRevocations({ versions: [1, 'a@1.0.0'], keys: ['kısa', 'b'.repeat(64)] }, null), { versions: ['a@1.0.0'], keys: ['b'.repeat(64)] });
});

test('decideLoad: iptal edilen sürüm ve anahtar için revoked (her koşulda engel)', () => {
  const rs = { versions: ['tr.ornek.sayac@0.8.0'], keys: [KEYS.x.keyid] };
  const byVer = T.revocationStatus(rs, { id: 'tr.ornek.sayac', version: '0.8.0' });
  const byKey = T.revocationStatus(rs, { id: 'tr.ornek.sayac', version: '1.0.0', signerPublicKey: KEYS.x.pub });
  for (const revoked of [byVer, byKey]) {
    // en gevşek koşullar: SECURELOAD=0, güvenilir konum, güvenilir imza, aynı özetle onay
    const d = P.decideLoad({ secureload: 0, inTrustedPath: true, sig: 'valid-trusted', consent: { hash: 'h' }, hash: 'h', revoked });
    assert.equal(d.action, 'block');
    assert.ok(d.revoked);
    assert.equal(d.revoked.kind, revoked.kind);
    assert.equal(d.revoked.key, revoked.key);
    assert.equal(d.reasons[0], revoked.reason);
    assert.equal(P.decideLoad({ enabled: false, revoked }).action, 'block');
  }
  // iptal yoksa eski davranış aynen
  const plain = P.decideLoad({ secureload: 0, inTrustedPath: true, sig: 'valid-trusted', consent: { hash: 'h' }, hash: 'h', revoked: null });
  assert.equal(plain.action, 'load');
  assert.equal(plain.revoked, undefined);
  assert.equal(P.decideLoad({ revoked: { kind: 'key', key: 'k' } }).revoked.kind, 'key');
});

// ---------------------------------------------------------------- çapraz doğrulayıcılar

test('çapraz: WebCrypto, Node ve noble aynı imzaları kabul, kurcalanmışları reddeder', async () => {
  const msg = new TextEncoder().encode(T.rootSigningMessage(ROOT1));
  const sigB64 = ROOT1.signatures[0].sig;
  const sig = P.base64ToBytes(sigB64);
  const key = KEYS.r1.raw;
  const bad = sig.slice(); bad[10] ^= 1;
  const msg2 = msg.slice(); msg2[msg2.length - 1] ^= 1;
  // S + L (değiştirilebilirlik: kanonik olmayan S) — RFC 8032 §5.1.7 katı doğrulayıcılar reddetmeli
  const L = (1n << 252n) + 27742317777372353535851937790883648493n;
  let s = 0n; for (let i = 63; i >= 32; i--) s = (s << 8n) | BigInt(sig[i]);
  const sPlusL = s + L;
  const mall = sig.slice();
  let x = sPlusL; for (let i = 32; i < 64; i++) { mall[i] = Number(x & 0xffn); x >>= 8n; }
  for (const [name, vs] of [['webcrypto', WEB], ['node', NODE], ['noble', NOBLE]]) {
    assert.equal(await T.verifyEd25519(msg, sig, key, vs), true, `${name} geçerli`);
    assert.equal(await T.verifyEd25519(msg, bad, key, vs), false, `${name} bozuk imza`);
    assert.equal(await T.verifyEd25519(msg2, sig, key, vs), false, `${name} değişmiş ileti`);
    assert.equal(await T.verifyEd25519(msg, sig, KEYS.r2.raw, vs), false, `${name} başka anahtar`);
    if (sPlusL < (1n << 256n)) assert.equal(await T.verifyEd25519(msg, mall, key, vs), false, `${name} S+L`);
  }
});

test('çapraz: uçtan uca depo doğrulaması üç doğrulayıcıyla aynı sonucu verir; noble RFC 8032 test vektörü', async () => {
  const root2 = signRoot(makeRoot({ version: 2, root: ['r2', 'r3', 'r4'] }), ['r2', 'r3', 'r4']);
  const cat = makeCatalog();
  const ts = makeTs(cat);
  const bad = structuredClone(cat); bad.catalogVersion = 7; bad.generatedAt = '2026-12-14T09:00:01Z';
  for (const vs of [WEB, NODE, NOBLE, T.DEFAULT_VERIFIERS]) {
    const r = await T.verifyRepository({ trustedRoot: ROOT1, rootChain: [root2], timestamp: ts, catalog: cat, now: NOW, verifiers: vs });
    assert.ok(r.ok, JSON.stringify(r.errors));
    assert.equal(r.root.version, 2);
    const rb = await T.verifyRepository({ trustedRoot: ROOT1, rootChain: [root2], timestamp: ts, catalog: bad, now: NOW, verifiers: vs });
    assert.deepEqual(codes(rb), ['E_DIGEST']);
  }
  // RFC 8032 §7.1 TEST 1 (boş ileti)
  const hex = (h) => new Uint8Array(h.match(/../g).map((b) => parseInt(b, 16)));
  const pk = hex('d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  const sg = hex('e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b');
  for (const vs of [WEB, NODE, NOBLE]) assert.equal(await T.verifyEd25519(new Uint8Array(0), sg, pk, vs), true);
  // birinci doğrulayıcı "desteklenmiyor" derse sıradakine geçilir
  const unsupported = async () => { throw Object.assign(new Error('x'), { unsupported: true }); };
  assert.equal(await T.verifyEd25519(new Uint8Array(0), sg, pk, [unsupported, T.nobleVerify]), true);
});

// ---------------------------------------------------------------- root-keys

test('root-keys: sabitlenmiş kök yok → mağaza kapalı; içe aktarılan kök ve saklanan kök seçimi', async () => {
  assert.equal(K.PINNED_ROOTS.length, 0, 'kök töreni yapılmadan sabitlenmiş kök olmamalı');
  assert.equal(K.pinnedRoot(), null);
  const none = await K.selectTrustAnchor({ verifiers: NODE });
  assert.deepEqual(codes(none), ['E_NO_ROOT']);

  const imp = await K.selectTrustAnchor({ imported: ROOT1, verifiers: NODE });
  assert.ok(imp.ok);
  assert.equal(imp.source, 'imported');
  assert.equal(imp.anchorDigest, T.rootDigest(ROOT1));

  const bad = signRoot(makeRoot(), ['r1']);
  const rb = await K.selectTrustAnchor({ imported: bad, verifiers: NODE });
  assert.equal(rb.ok, false);
  assert.deepEqual(codes(rb), ['E_THRESHOLD']);

  const root2 = signRoot(makeRoot({ version: 2 }), ['r1', 'r2']);
  const st = await K.selectTrustAnchor({ pinned: ROOT1, stored: { root: root2, anchorDigest: T.rootDigest(ROOT1) }, verifiers: NODE });
  assert.equal(st.source, 'stored');
  assert.equal(st.root.version, 2);
  // başka çapadan türemiş saklanan kök kullanılmaz
  const other = await K.selectTrustAnchor({ pinned: ROOT1, stored: { root: root2, anchorDigest: 'c'.repeat(64) }, verifiers: NODE });
  assert.equal(other.source, 'pinned');
  assert.equal(other.warnings[0].code, 'W_STORED_OTHER_ANCHOR');
  // aynı sürümde farklı saklanan kök
  const fork = signRoot(makeRoot({ expires: '2027-07-01T00:00:00Z' }), ['r1', 'r2']);
  const fk = await K.selectTrustAnchor({ pinned: ROOT1, stored: { root: fork, anchorDigest: T.rootDigest(ROOT1) }, verifiers: NODE });
  assert.equal(fk.root, ROOT1);
  assert.equal(fk.warnings[0].code, 'W_STORED_FORK');
  // pinnedRoot en yüksek sürümü seçer
  assert.equal(K.pinnedRoot([{ name: 'a', root: ROOT1 }, { name: 'b', root: root2 }]).version, 2);
});

test('root-keys: politika uyarıları (eşik, anahtar sayısı, paylaşılan rol, süre)', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  assert.deepEqual(K.checkRootPolicy(ROOT1, { now }).warnings, []);
  const weak = signRoot(makeRoot({ root: ['r1'], rootT: 1, catalog: ['r1'], expires: '2029-01-01T00:00:00Z' }), ['r1']);
  const w = K.checkRootPolicy(weak, { now }).warnings.map((x) => x.code).sort();
  assert.deepEqual(w, ['W_LIFETIME', 'W_ROLE_SHARED', 'W_ROOT_KEYS', 'W_ROOT_THRESHOLD']);
  assert.equal(K.lifetimeWarning('timestamp', '2026-12-25T00:00:00Z', { now }), null);
  assert.equal(K.lifetimeWarning('timestamp', '2027-02-01T00:00:00Z', { now }).code, 'W_LIFETIME');
  assert.equal(K.lifetimeWarning('catalog', '2027-01-14T00:00:00Z', { now }), null);
});

test('saf modüller: trust.js ve root-keys.js ağ / DOM / node: içe aktarmaz', () => {
  for (const f of ['../src/store/trust.js', '../src/store/root-keys.js']) {
    const src = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|document\.|window\./.test(src), f);
    assert.ok(!/from\s+['"]node:/.test(src), f);
  }
});
