// Ü6 hesap-yetki istemcisi: kademe tablosu, yetki belirteci doğrulaması, yapılandırma, PKCE, lisans yöneticisi, özellik
// eşlemesi, NOTICE / Hakkında verisi, uçtan uca (yerel sunucu, dış hizmet yok). Ayrıntı: docs/features/hesap-yetki.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { FEATURES, PLANS, featuresFor, limitsFor, effectivePlan, trialStatus, higherPlan, TRIAL_DAYS, OFFLINE_GRACE_DAYS } from '../src/license/plans.js';
import { verifyEntitlement, verifyRevocationList, verifyJws, keyMap, bytesToB64u, b64uToBytes, peekClaims } from '../src/license/token.js';
import { resolveConfig, normIssuer, PINNED_ENTITLEMENT_KEYS } from '../src/license/keys.js';
import { createPkce, authorizeUrl, checkCallback } from '../src/license/pkce.js';
import { createLicenseManager, memoryStorage } from '../src/license/manager.js';
import { createAccountApi, ApiError } from '../src/license/api.js';
import { syncEntitlement } from '../src/license/sync.js';
import { createFeatureMap, DEFAULT_FEATURE_COMMANDS } from '../src/license/features.js';
import { THIRD_PARTY, sourceUrl, APP_VERSION, SOURCE_REPO } from '../src/license/notice.js';
import { nodeVerifier, nobleVerify } from '../src/store/trust.js';

const root = new URL('../', import.meta.url);
const verifiers = [nodeVerifier(crypto)];
const DAY = 86400000;

function keypair(kid = 'k1') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return { kid, privateKey, x: publicKey.export({ format: 'jwk' }).x };
}
function sign(kp, payload, header = {}) {
  const h = { alg: 'EdDSA', typ: 'vc-ent+jwt', kid: kp.kid, ...header };
  const input = `${Buffer.from(JSON.stringify(h)).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
  return `${input}.${crypto.sign(null, Buffer.from(input), kp.privateKey).toString('base64url')}`;
}
const NOW = Date.UTC(2027, 1, 1, 12);
function claims(over = {}) {
  const iat = Math.floor(NOW / 1000);
  return { v: 1, iss: 'https://hesap.test', aud: 'voltcad-desktop', sub: 'u_1', jti: 'e_1', iat, nbf: iat - 60, exp: iat + 86400, grace: iat + 14 * 86400, plan: 'pro', features: featuresFor('pro'), limits: limitsFor('pro'), seat: null, trial: null, dev: 'A'.repeat(43), ev: true, ...over };
}

test('kademe tablosu: plan §2.2 (Standard ⊂ Pro ⊂ Team, deneme = Pro, eğitim filigranı, Team ≥ 3 koltuk)', () => {
  for (const f of PLANS.standard.features) assert.ok(PLANS.pro.features.includes(f));
  for (const f of PLANS.pro.features) assert.ok(PLANS.team.features.includes(f));
  assert.deepEqual([...PLANS.trial.features], [...PLANS.pro.features]);
  assert.equal(PLANS.edu.watermark, 'edu');
  assert.equal(PLANS.team.minSeats, 3);
  assert.deepEqual(featuresFor('free'), []);
  assert.ok(featuresFor('team', { role: 'admin' }).includes('team.admin'));
  assert.ok(!featuresFor('team', { role: 'member' }).includes('team.admin'));
  assert.ok(!PLANS.standard.features.includes('elec.calc'));
  for (const p of Object.values(PLANS)) for (const f of p.features) assert.ok(FEATURES.includes(f), f);
  assert.equal(higherPlan('standard', 'pro'), 'pro');
  assert.equal(TRIAL_DAYS, 30);
  assert.equal(OFFLINE_GRACE_DAYS, 14);
  // etkin plan: en yüksek kademe, süresi geçen sayılmaz
  assert.deepEqual(effectivePlan({ subscription: { plan: 'standard', until: NOW + DAY }, trial: { ends: NOW + DAY } }, NOW).plan, 'trial');
  assert.equal(effectivePlan({ subscription: { plan: 'pro', until: NOW + DAY }, trial: { ends: NOW + DAY } }, NOW).plan, 'pro');
  assert.equal(effectivePlan({ subscription: { plan: 'pro', until: NOW - 1 } }, NOW).plan, 'free');
  assert.equal(effectivePlan({ team: { until: NOW + DAY, role: 'admin' } }, NOW).role, 'admin');
  const both = (a, b) => { const e = effectivePlan({ subscription: { plan: a, until: NOW + DAY }, grant: { plan: b, until: NOW + 2 * DAY } }, NOW); return [e.plan, e.until - NOW]; };
  assert.deepEqual([both('pro', 'standard'), both('standard', 'pro'), both('pro', 'pro'), both('pro', 'edu'), both('edu', 'pro')], [['pro', DAY], ['pro', 2 * DAY], ['pro', 2 * DAY], ['pro', DAY], ['pro', 2 * DAY]]);
  assert.equal(effectivePlan({ subscription: { plan: 'team', until: NOW + DAY } }, NOW).plan, 'free', 'team yalnız ekip üyeliğinden gelir');
  assert.deepEqual(trialStatus(null, NOW), { state: 'none', daysLeft: 0, canStart: true, canExtend: false });
  assert.equal(trialStatus({ ends: NOW + 2.5 * DAY }, NOW).daysLeft, 3);
  assert.equal(trialStatus({ ends: NOW - DAY }, NOW).canExtend, true);
  assert.equal(trialStatus({ ends: NOW - 31 * DAY }, NOW).canExtend, false);
  assert.equal(trialStatus({ ends: NOW + DAY, extended: true }, NOW).canExtend, false);
});

test('yetki belirteci: geçerli / çevrimdışı / süresi dolmuş; noble ve Node doğrulayıcıları aynı kararı verir', async () => {
  const kp = keypair();
  const keys = [{ kid: kp.kid, x: kp.x }];
  const tok = sign(kp, claims());
  const o = { keys, issuers: ['https://hesap.test'], device: 'A'.repeat(43), now: NOW, verifiers };
  let v = await verifyEntitlement(tok, o);
  assert.equal(v.status, 'valid');
  assert.equal(v.ok, true);
  assert.equal(v.claims.plan, 'pro');
  v = await verifyEntitlement(tok, { ...o, verifiers: [nobleVerify] });
  assert.equal(v.status, 'valid', '@noble/ed25519 yedeği');
  v = await verifyEntitlement(tok, { ...o, now: NOW + 2 * DAY });
  assert.equal(v.status, 'offline');
  assert.equal(v.ok, true);
  v = await verifyEntitlement(tok, { ...o, now: NOW + 15 * DAY });
  assert.equal(v.status, 'expired');
  assert.equal(v.ok, false);
  v = await verifyEntitlement(tok, { ...o, verifiers: [] });
  assert.equal(v.reason, 'unverifiable', 'doğrulayıcı yoksa kapalı başarısız');
  assert.equal(peekClaims(tok).sub, 'u_1');
});

test('yetki belirteci: RFC 8725 saldırıları ve biçim denetimi', async () => {
  const kp = keypair();
  const other = keypair('k1');
  const keys = [{ kid: kp.kid, x: kp.x }];
  const o = { keys, issuers: ['https://hesap.test'], now: NOW, verifiers };
  const good = sign(kp, claims());
  const [h, p] = good.split('.');
  const reason = async (tok, extra = {}) => (await verifyEntitlement(tok, { ...o, ...extra })).reason;
  assert.equal(await reason(sign(kp, claims(), { alg: 'none' })), 'alg');
  assert.equal(await reason(sign(kp, claims(), { alg: 'HS256' })), 'alg');
  assert.equal(await reason(`${h}.${p}.`), 'signature');
  assert.equal(await reason(sign(kp, claims(), { typ: 'JWT' })), 'typ');
  assert.equal(await reason(sign(kp, claims(), { jwk: { kty: 'OKP', x: other.x } })), 'header');
  assert.equal(await reason(sign(kp, claims(), { jku: 'https://evil/jwks' })), 'header');
  assert.equal(await reason(sign(kp, claims(), { kid: 'baska' })), 'kid');
  assert.equal(await reason(sign(other, claims())), 'signature', 'aynı kid, başka anahtar');
  // yük değiştirildi (plan yükseltme)
  const forged = `${h}.${Buffer.from(JSON.stringify(claims({ plan: 'team' }))).toString('base64url')}.${good.split('.')[2]}`;
  assert.equal(await reason(forged), 'signature');
  assert.equal(await reason(sign(kp, claims({ plan: 'platinum' }))), 'claims');
  assert.equal(await reason(sign(kp, claims({ v: 2 }))), 'claims');
  assert.equal(await reason(sign(kp, claims({ grace: claims().exp - 1 }))), 'claims');
  assert.equal(await reason(sign(kp, claims({ iss: 'https://evil' }))), 'iss');
  assert.equal(await reason(good, { issuers: [] }), 'iss', 'iss listesi boşsa her belirteç reddedilir');
  assert.equal(await reason(good, { audience: 'voltcad-web' }), 'aud');
  assert.equal((await verifyEntitlement(good, { ...o, device: 'B'.repeat(43) })).status, 'device');
  assert.equal((await verifyEntitlement(good, { ...o, revoked: new Set(['e_1']) })).status, 'revoked');
  assert.equal((await verifyEntitlement(good, { ...o, lastSeen: NOW + 2 * DAY })).status, 'clock');
  assert.equal((await verifyEntitlement(sign(kp, claims({ nbf: Math.floor(NOW / 1000) + 3600 })), o)).status, 'clock');
  // bilinmeyen özellik düşer
  assert.deepEqual((await verifyEntitlement(sign(kp, claims({ features: ['elec.calc', 'uydurma'] })), o)).claims.features, ['elec.calc']);
  assert.equal(await reason('a.b'), 'format');
  assert.equal(await reason('x'.repeat(20000)), 'format');
  assert.equal(await reason(12), 'format');
  // küçük mertebeli anahtar anahtar listesine hiç girmez
  const zero = bytesToB64u(new Uint8Array(32).fill(0)); // y = 0
  const one = new Uint8Array(32); one[0] = 1;
  assert.equal(keyMap([{ kid: 'z', x: zero }, { kid: 'o', x: bytesToB64u(one) }, { kid: kp.kid, x: kp.x }, { kid: 'kisa', x: 'AAAA' }]).size, 1);
  assert.deepEqual([...b64uToBytes('AQID')], [1, 2, 3]);
  assert.throws(() => b64uToBytes('a+b'));
  assert.equal((await verifyJws(good, { typ: 'vc-ent+jwt', keys: keyMap(keys), verifiers })).ok, true);
});

test('iptal listesi doğrulaması', async () => {
  const kp = keypair();
  const keys = [{ kid: kp.kid, x: kp.x }];
  const iat = Math.floor(NOW / 1000);
  const list = sign(kp, { v: 1, iss: 'https://hesap.test', iat, exp: iat + 86400, jti: ['e_1', 'e_2', 5] }, { typ: 'vc-revoc+jwt' });
  const r = await verifyRevocationList(list, { keys, issuers: ['https://hesap.test'], now: NOW, verifiers });
  assert.equal(r.ok, true);
  assert.deepEqual([...r.jti], ['e_1', 'e_2']);
  assert.equal((await verifyRevocationList(list, { keys, issuers: ['https://hesap.test'], now: NOW + 2 * DAY, verifiers })).reason, 'expired');
  assert.equal((await verifyRevocationList(sign(kp, { v: 1 }, { typ: 'vc-ent+jwt' }), { keys, issuers: ['https://hesap.test'], now: NOW, verifiers })).reason, 'typ');
});

test('yapılandırma: derleme ortamı, yalnız loopback geliştirici sunucusu, topluluk derlemesinde kip kapalı', () => {
  assert.deepEqual(PINNED_ENTITLEMENT_KEYS, [], 'tören yapılmadı: sabit anahtar yok');
  let c = resolveConfig({ env: {} });
  assert.equal(c.mode, 'off');
  assert.equal(c.issuer, null);
  c = resolveConfig({ env: { VITE_VOLTCAD_ACCOUNT_URL: 'https://hesap.voltcad.test', VITE_VOLTCAD_ENT_KEYS: '[{"kid":"a","x":"b"}]' } });
  assert.equal(c.issuer, 'https://hesap.voltcad.test');
  assert.equal(c.mode, 'strict');
  assert.equal(c.keys.length, 1);
  assert.equal(resolveConfig({ env: { VITE_VOLTCAD_ACCOUNT_URL: 'https://h.test', VITE_VOLTCAD_LICENSE_MODE: 'honor' } }).mode, 'honor');
  assert.equal(resolveConfig({ env: { VITE_VOLTCAD_ACCOUNT_URL: 'http://h.test' } }).issuer, null, 'düz http uzak sunucu yok');
  c = resolveConfig({ env: {}, dev: { issuer: 'http://127.0.0.1:8787', keys: [{ kid: 'd', x: 'y' }] } });
  assert.equal(c.source, 'dev');
  assert.equal(c.mode, 'honor');
  assert.equal(resolveConfig({ env: {}, dev: { issuer: 'https://evil.example' } }).source, 'none', 'geliştirici ayarıyla uzak sunucu tanımlanamaz');
  assert.equal(resolveConfig({ env: { VITE_VOLTCAD_ACCOUNT_URL: 'https://h.test' }, dev: { issuer: 'http://127.0.0.1:1' } }).source, 'build', 'resmî yapılandırma önceliklidir');
  assert.equal(normIssuer('https://h.test/yol'), null);
  assert.equal(normIssuer('https://u:p@h.test'), null);
});

test('PKCE: S256 doğrulayıcı/meydan okuma, yetkilendirme adresi, geri dönüş denetimi (state, RFC 9207 iss)', async () => {
  const p = await createPkce();
  assert.match(p.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(p.challenge, crypto.createHash('sha256').update(p.verifier).digest('base64url'));
  assert.notEqual((await createPkce()).state, p.state);
  const u = new URL(authorizeUrl({ issuer: 'https://h.test', clientId: 'voltcad-desktop', redirectUri: 'http://127.0.0.1:5/callback', pkce: p }));
  assert.equal(u.pathname, '/oauth/authorize');
  assert.equal(u.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(u.searchParams.get('response_type'), 'code');
  assert.match(u.searchParams.get('scope'), /offline_access/);
  assert.deepEqual(checkCallback({ code: 'c', state: p.state, iss: 'https://h.test' }, { state: p.state, issuer: 'https://h.test' }), { ok: true, code: 'c' });
  assert.equal(checkCallback({ code: 'c', state: 'baska' }, { state: p.state, issuer: 'https://h.test' }).error, 'state_mismatch');
  assert.equal(checkCallback({ code: 'c', state: p.state, iss: 'https://evil' }, { state: p.state, issuer: 'https://h.test' }).error, 'issuer_mismatch');
  assert.equal(checkCallback({ error: 'access_denied', state: p.state }, { state: p.state, issuer: 'https://h.test' }).error, 'access_denied');
  assert.equal(checkCallback(null, { state: p.state }).ok, false);
});

test('lisans yöneticisi: kipler, önbellek, geçersiz belirteç alınmaz, iptal, çıkış', async () => {
  const kp = keypair();
  const config = { issuer: 'https://hesap.test', keys: [{ kid: kp.kid, x: kp.x }], mode: 'strict' };
  let now = NOW;
  const storage = memoryStorage();
  const mk = () => createLicenseManager({ config, storage, deviceHash: async () => 'A'.repeat(43), verifiers, now: () => now });
  const m = mk();
  await m.init();
  assert.equal(m.state().status, 'none');
  assert.deepEqual(m.decide('elec.calc'), { allowed: false, mode: 'strict', reason: 'not_signed_in' });
  const bad = await m.setToken(sign(keypair('k1'), claims()));
  assert.equal(bad.ok, false);
  assert.equal(m.token, null, 'doğrulanmayan belirteç önbelleğe girmez');
  let changes = 0;
  m.onChange(() => changes++);
  assert.equal((await m.setToken(sign(kp, claims({ plan: 'standard', features: featuresFor('standard') })))).ok, true);
  assert.ok(changes > 0);
  assert.equal(m.state().plan, 'standard');
  assert.equal(m.has('file.save'), true);
  assert.deepEqual(m.decide('elec.calc'), { allowed: false, mode: 'strict', reason: 'no_entitlement' });
  assert.equal(m.decide('bilinmeyen').allowed, true);
  // yeni örnek önbellekten açılır
  await m.setSession({ access: 'a', refresh: 'r', accessExp: 0 });
  const m2 = mk();
  const st = await m2.init();
  assert.equal(st.plan, 'standard');
  assert.equal(st.signedIn, true);
  // çevrimdışı ve süresi dolmuş
  now = NOW + 3 * DAY;
  await m2.evaluate();
  assert.equal(m2.state().offline, true);
  assert.equal(m2.state().offlineDaysLeft, 11);
  assert.equal(m2.has('file.save'), true);
  now = NOW + 20 * DAY;
  await m2.evaluate();
  assert.deepEqual(m2.decide('file.save'), { allowed: false, mode: 'strict', reason: 'expired' });
  assert.equal(m2.state().plan, 'free');
  now = NOW;
  // saat geri alma: 3. günde görülmüş belirteç 0. güne geri alınmış saatte güvenilmez
  await m2.evaluate();
  assert.equal(m2.state().status, 'clock');
  now = NOW + 3 * DAY;
  // iptal listesi
  const iat = Math.floor(now / 1000);
  assert.equal(await m2.setRevocations(sign(kp, { v: 1, iss: 'https://hesap.test', iat, exp: iat + 86400, jti: ['e_1'] }, { typ: 'vc-revoc+jwt' })), true);
  assert.equal(m2.state().status, 'revoked');
  assert.equal(await m2.setRevocations('bozuk'), false);
  await m2.signOut();
  assert.equal(m2.state().signedIn, false);
  assert.equal(m2.state().status, 'none');
  assert.equal(await storage.load(), null);
  // kip kapalı: her şey açık
  const off = createLicenseManager({ config: { issuer: null, keys: [], mode: 'off' }, storage: memoryStorage() });
  await off.init();
  assert.deepEqual(off.decide('elec.calc'), { allowed: true, mode: 'off', reason: 'off' });
});

test('saat geri alınırsa önbellekteki belirteç güvenilmez', async () => {
  const kp = keypair();
  const config = { issuer: 'https://hesap.test', keys: [{ kid: kp.kid, x: kp.x }], mode: 'strict' };
  let now = NOW;
  const storage = memoryStorage();
  const m = createLicenseManager({ config, storage, verifiers, now: () => now });
  await m.init();
  await m.setToken(sign(kp, claims({ dev: undefined })));
  now = NOW + 10 * DAY; // çevrimdışı tolerans içinde açıldı → lastSeen ilerler
  await m.evaluate();
  const m2 = createLicenseManager({ config, storage, verifiers, now: () => NOW + DAY });
  await m2.init();
  assert.equal(m2.state().status, 'clock', '10. günde görülen belirteç 1. güne geri alınmış saatte reddedilir');
});

test('özellik eşlemesi: varsayılan komutlar gerçekten kayıtlı, kayıt ve geri alma', () => {
  const src = fs.readdirSync(new URL('src/ext/', root)).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(new URL(`src/ext/${f}`, root), 'utf8')).join('\n');
  for (const names of Object.values(DEFAULT_FEATURE_COMMANDS)) for (const n of names) assert.ok(src.includes(`'${n}')`), `${n} bir registerCommand/registerAction adı değil`);
  const m = createFeatureMap();
  assert.equal(m.featureOf('arcflash'), 'elec.calc');
  assert.equal(m.featureOf('boqcost'), 'data.catalog');
  assert.equal(m.featureOf('line'), null, 'temel çizim kilitlenmez');
  assert.equal(m.featureOf('voltdrop'), null);
  const off = m.register('ai.quota', ['agentChat', 'arcflash']);
  assert.equal(m.featureOf('agentChat'), 'ai.quota');
  assert.equal(m.featureOf('arcflash'), 'ai.quota');
  off();
  assert.equal(m.featureOf('agentChat'), null);
  assert.equal(m.featureOf('arcflash'), 'elec.calc', 'geri alınca önceki eşleme döner');
  assert.throws(() => m.register('uydurma', ['x']));
});

test('NOTICE ve Hakkında: GPL kaynak bağlantısı, üçüncü taraf listesi paketlerle tutarlı', () => {
  const notice = fs.readFileSync(new URL('NOTICE', root), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(new URL('package.json', root), 'utf8'));
  assert.match(notice, /GNU General Public/);
  assert.ok(notice.includes(SOURCE_REPO));
  for (const c of THIRD_PARTY) {
    assert.ok(notice.includes(c.license), `${c.name} lisansı NOTICE'ta yok`);
    assert.ok(notice.includes(c.url), `${c.name} adresi NOTICE'ta yok`);
  }
  // dağıtılan bağımlılıkların her biri NOTICE'ta, sürümüyle
  for (const name of Object.keys(pkg.dependencies)) {
    assert.ok(notice.includes(name), `${name} NOTICE'ta yok`);
    let ver = null;
    try { ver = JSON.parse(fs.readFileSync(new URL(`node_modules/${name}/package.json`, root), 'utf8')).version; } catch { /* kurulmamış */ }
    if (ver) assert.ok(notice.includes(`${name} ${ver}`), `${name} ${ver} sürümü NOTICE ile eşleşmiyor`);
  }
  for (const dep of ['occt-wasm']) assert.ok(notice.includes(dep));
  assert.equal(APP_VERSION, pkg.version);
  assert.equal(sourceUrl('0.9.0'), `${SOURCE_REPO}/tree/v0.9.0`);
  assert.equal(sourceUrl('0.9.0-rc.1'), `${SOURCE_REPO}/tree/v0.9.0-rc.1`);
  assert.equal(sourceUrl('bozuk'), SOURCE_REPO);
  assert.ok(pkg.build.extraResources.includes('NOTICE'), 'masaüstü paketine NOTICE girer');
  assert.ok(pkg.build.extraResources.includes('LICENSE'));
});

test('uçtan uca: yerel hesap sunucusu + istemci API + lisans yöneticisi (dış hizmet yok)', async () => {
  const { startServer, req, signupLegal } = await import('../server/tests/_helpers.js');
  const s = await startServer();
  try {
    const email = 'istemci@ornek.com', password = 'istemci-uzun-parola';
    await req(s.base, 'POST', '/v1/accounts', { body: { email, password, legal: signupLegal() } });
    const vtok = [...s.mailer.outbox].reverse().find((m) => m.kind === 'verify').token;
    await req(s.base, 'POST', '/v1/accounts/verify', { body: { token: vtok, password } });
    const config = { issuer: s.base, keys: s.keys.map((k) => ({ kid: k.kid, x: k.x })), mode: 'strict' };
    const device = crypto.createHash('sha256').update('voltcad-device-v1:test').digest('base64url');
    const storage = memoryStorage();
    const mgr = createLicenseManager({ config, storage, deviceHash: async () => device, verifiers, now: () => s.now() });
    await mgr.init();
    const sent = [];
    const send = async (rq) => { sent.push(rq); return fetch(rq.url, { method: rq.method, headers: rq.headers, body: rq.body }); };
    const api = createAccountApi({ issuer: s.base, send, now: () => s.now(), onSession: (x) => mgr.setSession(x) });
    // tarayıcı adımı (kullanıcının sistem tarayıcısında yaptığı)
    const pkce = await createPkce();
    const redirectUri = 'http://127.0.0.1:49152/callback';
    const page = await req(s.base, 'GET', new URL(authorizeUrl({ issuer: s.base, clientId: api.clientId, redirectUri, pkce })).pathname + new URL(authorizeUrl({ issuer: s.base, clientId: api.clientId, redirectUri, pkce })).search);
    const rid = /name="req" value="([^"]+)"/.exec(page.text)[1], csrf = /name="csrf" value="([^"]+)"/.exec(page.text)[1];
    const loc = new URL((await req(s.base, 'POST', '/oauth/login', { form: { req: rid, csrf, email, password } })).headers.get('location'));
    const cb = checkCallback(Object.fromEntries(loc.searchParams), { state: pkce.state, issuer: s.base });
    assert.equal(cb.ok, true);
    // uygulama adımı
    await api.exchangeCode({ code: cb.code, redirectUri, verifier: pkce.verifier });
    assert.equal(api.signedIn(), true);
    assert.equal(mgr.state().signedIn, true);
    assert.ok(sent.every((x) => typeof x.summary === 'string' && x.summary), 'her gönderimin önizleme açıklaması var');
    await assert.rejects(api.trialExtend(), (e) => e instanceof ApiError && e.error === 'trial_not_extendable');
    await api.trialStart();
    const act = await api.activate({ device, deviceName: 'Test' });
    assert.equal((await mgr.setToken(act.token)).ok, true);
    assert.equal(mgr.state().plan, 'trial');
    assert.equal(mgr.has('elec.calc'), true);
    assert.equal(mgr.state().trial.daysLeft, 30);
    // erişim belirteci süresi dolunca yenileme belirteciyle kendiliğinden yenilenir (döner)
    const r1 = api.session.refresh;
    s.now.advance(16 * 60000);
    const me = await api.me();
    assert.equal(me.email, email);
    assert.notEqual(api.session.refresh, r1);
    assert.equal(mgr.session.refresh, api.session.refresh, 'yeni oturum önbelleğe yazıldı');
    // iptal listesi
    const rl = await api.revocations();
    assert.equal(await mgr.setRevocations(rl.list), true);
    // çıkış: sunucuda da kapanır
    const refresh = api.session.refresh;
    await api.signOut();
    const r = await req(s.base, 'POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: refresh, client_id: 'voltcad-desktop' } });
    assert.equal(r.status, 400);
    // gövdede parola hiçbir zaman yok (parola yalnız tarayıcıda sunucuya girilir)
    assert.ok(!sent.some((x) => String(x.body || '').includes(password)));
  } finally { await s.close(); }
});

test('eşzamanlı çağrılar yenileme belirtecini bir kez kullanır (yeniden kullanım = oturum kapanır)', async () => {
  let refreshes = 0, t = 0;
  const send = async ({ url, headers }) => {
    const j = (status, o) => ({ ok: status < 400, status, json: async () => o });
    await new Promise((r) => setTimeout(r, 5));
    if (url.endsWith('/oauth/token')) { refreshes++; return refreshes > 1 ? j(400, { error: 'invalid_grant' }) : j(200, { access_token: 'yeni', refresh_token: 'r2', expires_in: 900 }); }
    return headers.authorization === 'Bearer yeni' ? j(200, { ok: 1 }) : j(401, { error: 'invalid_token' });
  };
  const api = createAccountApi({ issuer: 'https://hesap.test', send, now: () => t });
  api.setSession({ access: 'eski', refresh: 'r1', accessExp: 10 });
  t = 20; // süre doldu
  await Promise.all([api.me(), api.devices(), api.trialStart()]);
  api.setSession({ access: 'eski2', refresh: 'r3', accessExp: 1e9 });
  refreshes = 0; // sunucu 401 verdi
  await Promise.all([api.me(), api.devices()]);
  assert.equal(refreshes, 1);
  assert.equal(api.session.access, 'yeni');
});

test('iptal kalıcıdır: liste 24 saatte eskise de iptal edilmiş belirteç yeniden geçerli olmaz; büyük liste kabul edilir', async () => {
  const kp = keypair();
  const config = { issuer: 'https://hesap.test', keys: [{ kid: kp.kid, x: kp.x }], mode: 'strict' };
  let now = NOW;
  const storage = memoryStorage();
  const mk = () => createLicenseManager({ config, storage, verifiers, now: () => now });
  const m = mk();
  await m.init();
  await m.setToken(sign(kp, claims()));
  const iat = Math.floor(now / 1000);
  const jti = ['e_1', ...Array.from({ length: 3000 }, (_, i) => `e_${String(i).padStart(22, 'x')}`)];
  assert.equal(await m.setRevocations(sign(kp, { v: 1, iss: 'https://hesap.test', iat, exp: iat + 86400, jti }, { typ: 'vc-revoc+jwt' })), true);
  assert.equal(m.state().status, 'revoked');
  assert.ok(JSON.stringify(await storage.load()).length < 32 * 1024, 'liste önbelleğe yazılmaz (IPC sınırı 32 KB)');
  now += 2 * DAY;
  const m2 = mk();
  await m2.init();
  assert.equal(m2.state().status, 'revoked');
});

test('açık kalan uygulamada süre dolar; ileri kaymış saat yeni belirteçle düzelir; deneme bitişi ayrı bildirilir', async () => {
  const kp = keypair();
  const config = { issuer: 'https://hesap.test', keys: [{ kid: kp.kid, x: kp.x }], mode: 'strict' };
  let now = NOW;
  const m = createLicenseManager({ config, storage: memoryStorage(), verifiers, now: () => now });
  await m.init();
  await m.setToken(sign(kp, claims()));
  assert.equal(m.has('elec.calc'), true);
  now = NOW + 2 * DAY; // evaluate() çağrılmadan
  assert.equal(m.state().offline, true);
  now = NOW + 15 * DAY;
  assert.equal(m.decide('elec.calc').reason, 'expired');
  // saat 10 gün ileriyken görüldü, sonra düzeltildi
  now = NOW + 10 * DAY; await m.evaluate();
  now = NOW + DAY; await m.evaluate();
  assert.equal(m.state().status, 'clock');
  const iat = Math.floor(now / 1000);
  await m.setToken(sign(kp, claims({ iat, nbf: iat, exp: iat + 86400, grace: iat + 14 * 86400 })));
  assert.equal(m.state().status, 'valid');
  const end = iat + 3600;
  await m.setToken(sign(kp, claims({ plan: 'trial', iat, nbf: iat, exp: end, grace: end, trial: { ends: end, extended: false } })));
  now += 2 * 3600000;
  assert.equal(m.decide('elec.calc').reason, 'trial_ended');
});

test('önbellek yazımları sıralıdır: yavaş biten eski kayıt yenisini ezmez', async () => {
  const kp = keypair();
  let disk = null, delay = 30;
  const storage = { async load() { return null; }, async save(o) { const s = JSON.stringify(o); const d = delay; delay = 0; await new Promise((r) => setTimeout(r, d)); disk = s; }, async clear() { disk = null; } };
  const m = createLicenseManager({ config: { issuer: 'https://hesap.test', keys: [{ kid: kp.kid, x: kp.x }], mode: 'strict' }, storage, verifiers, now: () => NOW });
  await m.init();
  await Promise.all([m.setSession({ access: 'a1', refresh: 'r1' }), m.setSession({ access: 'a2', refresh: 'r2' })]);
  assert.equal(JSON.parse(disk).session.refresh, 'r2');
  delay = 30;
  m.setSession({ access: 'a3', refresh: 'r3' });
  await m.signOut();
  assert.equal(disk, null, 'çıkıştan sonra geç kayıt oturumu geri getirmez');
});

test('cihaz başka yerden kaldırılınca çevrimiçi yenileme yetkiyi düşürür; iptal listesi yenilemeden önce uygulanır', async () => {
  const { startServer, registerAndVerify, loginDesktop } = await import('../server/tests/_helpers.js');
  const { syncEntitlement } = await import('../src/license/sync.js');
  const s = await startServer();
  try {
    const email = 'cihaz@ornek.com', pw = await registerAndVerify(s, email);
    s.ctx.entitlements.applySubscription({ email, plan: 'pro', until: s.now() + 90 * DAY });
    const device = 'B'.repeat(43);
    const paths = [];
    let stop = null; // {path, code}: bu yolun gönderimi durur
    const send = async (rq) => {
      const p = new URL(rq.url).pathname; paths.push(p);
      if (stop?.path === p) throw Object.assign(new Error('dur'), { code: stop.code });
      return fetch(rq.url, { method: rq.method, headers: rq.headers, body: rq.body });
    };
    const manager = createLicenseManager({ config: { issuer: s.base, keys: s.keys.map((k) => ({ kid: k.kid, x: k.x })), mode: 'strict' }, storage: memoryStorage(), deviceHash: async () => device, verifiers, now: () => s.now() });
    await manager.init();
    const api = createAccountApi({ issuer: s.base, send, now: () => s.now(), onSession: (x) => manager.setSession(x) });
    api.setSession(await loginDesktop(s, email, pw));
    const sync = (activate = false) => syncEntitlement({ api, manager, activate });
    await sync(true);
    assert.deepEqual(paths, ['/v1/entitlements/activate'], 'ilk etkinleştirmede fazladan gönderim yok');
    assert.equal(manager.has('elec.calc'), true);
    paths.length = 0;
    await sync();
    assert.deepEqual(paths, ['/v1/revocations', '/v1/entitlements/refresh']);
    // kullanıcı liste gönderimini iptal ederse işlem durur
    stop = { path: '/v1/revocations', code: 'CANCELLED' }; paths.length = 0;
    await assert.rejects(sync(), (e) => e.code === 'CANCELLED');
    assert.equal(paths.length, 1);
    // cihaz kaldırıldı; liste alınamasa bile sunucunun reddi yetkiyi düşürür
    s.ctx.entitlements.revokeDevice(s.ctx.store.find('devices', (d) => d.hash === device));
    stop = { path: '/v1/revocations', code: 'NET' };
    await assert.rejects(sync(), (e) => e.error === 'device_inactive');
    assert.equal(manager.state().status, 'revoked');
    assert.equal(manager.has('elec.calc'), false);
    stop = null;
    await sync(true);
    assert.equal(manager.has('elec.calc'), true, 'yeniden etkinleştirme');
    // oturum kapalı + cihaz iptal: liste yine uygulanır
    s.ctx.entitlements.revokeDevice(s.ctx.store.find('devices', (d) => d.hash === device));
    api.setSession({ access: 'x', refresh: 'y', accessExp: 1 });
    await assert.rejects(sync());
    assert.equal(manager.state().status, 'revoked');
    // iptal kalıcı: kayıt listeden düşse de geri gelmez
    s.ctx.store.t.revoked.clear();
    await manager.setRevocations((await api.revocations()).list);
    assert.equal(manager.state().status, 'revoked');
  } finally { await s.close(); }
});

test('çıkış, süren yenileme / etkinleştirme yanıtıyla geri alınmaz', async () => {
  let release; const held = new Promise((r) => { release = r; });
  const saved = [], tokens = [];
  const api = createAccountApi({
    issuer: 'https://hesap.test', onSession: (x) => saved.push(x),
    send: async ({ url }) => { if (/token$|activate$/.test(url)) await held; return { ok: true, status: 200, json: async () => ({ access_token: 'A2', refresh_token: 'R2', expires_in: 900, token: 'yetki' }) }; },
  });
  api.setSession({ access: 'A', refresh: 'R', accessExp: 1 }); // süresi dolmuş: önce yenilenir
  const me = api.me();
  await api.signOut();
  api.setSession({ access: 'B', refresh: 'RB' });
  const act = syncEntitlement({ api, activate: true, manager: { state: () => ({ device: 'd' }), setToken: async (x) => { tokens.push(x); return { ok: true }; } } });
  await api.signOut();
  release();
  await assert.rejects(me, (e) => e.error === 'not_signed_in');
  await assert.rejects(act);
  assert.equal(api.signedIn(), false);
  assert.equal(saved.at(-1), null, 'eski oturum önbelleğe yeniden yazılmaz');
  assert.deepEqual(tokens, []);
});
