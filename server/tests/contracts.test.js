// Hizmetler arası sözleşmeler: iş kutusu (kalıcılık, artan bekleme), depo istemcisi, yapılandırma, yasal onay doğrulaması
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { startServer, req, clock, signupLegal, registerAndVerify, loginDesktop, deviceHash, lastMail } from './_helpers.js';
import { createStorageClient } from '../src/storage-client.js';
import { retryDelay } from '../src/outbox.js';
import { createLegal, LegalError } from '../src/legal.js';
import { configFromEnv } from '../src/config.js';
import { createEd25519Verifier } from '../storage/src/auth.js';
import { generateKeySpec } from '../src/keys.js';
import { acceptAll } from './_world.js';
import { WAIVER_TEXT } from '../../src/legal/model.js';
import { verifyServiceToken } from '../../src/license/token.js';
import { nodeVerifier } from '../../src/store/trust.js';

const SECRET = 's'.repeat(40);
const ORDER = { no: 'VC-1', tarih: '10.01.2027', urun: 'VoltCAD Pro', kademe: 'Pro', donem: 'Yıllık', tutar: '1000', kdv: '200', toplam: '1200', para: 'TL', odeme: 'Kart', alici: { ad: 'Örnek *Alıcı*', eposta: 'a@ornek.test', adres: 'Örnek Sok. 1' } };

test('iş kutusu: süreç yeniden başlasa da iş kaybolmaz; bekleme artar ve 6 saatte kalır', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-outbox-'));
  const now = clock(), keys = [generateKeySpec('k')];
  const config = { dataFile: path.join(dir, 'db.json'), dataKey: crypto.randomBytes(32).toString('base64url'), storage: { url: 'http://127.0.0.1:9', serviceToken: SECRET } };
  const calls = [];
  let ok = false;
  const fetch = async (url, o) => { calls.push([o.method, url, o.headers.authorization, o.redirect]); if (!ok) throw new Error('kapalı'); return new Response('{"ok":true}'); };
  try {
    let s = await startServer({ now, keys, config, deps: { fetch } });
    const pw = await registerAndVerify(s, 'x@ornek.com');
    const { access_token: token } = await loginDesktop(s, 'x@ornek.com', pw);
    const id = s.ctx.store.userByEmail('x@ornek.com').id;
    assert.equal((await req(s.base, 'POST', '/v1/account/delete', { token, body: { confirm: 'DELETE', password: pw } })).status, 200);
    await s.ctx.outbox.idle();
    s.ctx.store.flush(s.ctx.audit);
    await s.close();
    assert.ok(!fs.readFileSync(config.dataFile, 'utf8').includes('x@ornek.com'), 'iş yalnız kimlik taşır');

    s = await startServer({ now, keys, config, deps: { fetch } });
    assert.equal(s.ctx.outbox.pending().length, 1);
    for (let i = 0; i < 12; i++) { now.advance(retryDelay(s.ctx.outbox.pending()[0].attempts)); await s.ctx.outbox.flush(); }
    assert.equal(s.ctx.outbox.pending()[0].attempts, 13);
    assert.equal(s.ctx.audit.list().filter((x) => x.type === 'outbox.stuck').length, 1);
    ok = true;
    now.advance(6 * 3600000);
    await s.ctx.outbox.flush();
    assert.equal(s.ctx.outbox.pending().length, 0);
    assert.deepEqual(calls.at(-1), ['DELETE', `http://127.0.0.1:9/v1/service/users/${encodeURIComponent(id)}`, `Bearer ${SECRET}`, 'error']);
    await s.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual([1, 2, 3, 10, 500].map(retryDelay), [60000, 120000, 240000, 6 * 3600000, 6 * 3600000]);
});

test('depo istemcisi: başarı yalnız {ok:true}; hata iletisinde gizli değer yok; kısa belirteç kabul edilmez', async () => {
  assert.throws(() => createStorageClient({ url: 'https://d.test', serviceToken: 'kisa' }), /32/);
  const answer = (status, body) => createStorageClient({ url: 'https://d.test', serviceToken: SECRET, fetch: async () => new Response(body, { status }) });
  await assert.rejects(answer(200, '<html>vekil sayfası</html>').eraseUser('u'), /200/);
  await assert.rejects(answer(401, '{"error":"UNAUTHORIZED"}').eraseUser('u'), (e) => /401 UNAUTHORIZED/.test(e.message) && !e.message.includes(SECRET));
  assert.equal((await answer(200, '{"ok":true,"folders":1}').removeTeamMember('t', 'u')).folders, 1);
});

test('yapılandırma: depo adresi ve servis belirteci birlikte; loopback yalnız geliştirmede; ödeme dosyası üretimde zorunlu', () => {
  const full = { VOLTCAD_ISSUER: 'https://hesap.test', VOLTCAD_ENT_KEYS: '[]', VOLTCAD_PRIVACY_URL: 'https://v.test/k', VOLTCAD_TERMS_URL: 'https://v.test/s', VOLTCAD_MAILER_MODULE: './p.mjs' };
  const err = (o) => configFromEnv({ ...full, ...o }).errors.join('\n');
  assert.equal(err({ VOLTCAD_STORAGE_URL: 'https://d.test', VOLTCAD_STORAGE_SERVICE_TOKEN: SECRET }), '');
  assert.match(err({ VOLTCAD_STORAGE_URL: 'https://d.test' }), /SERVICE_TOKEN/);
  assert.match(err({ VOLTCAD_STORAGE_URL: 'http://127.0.0.1:8788', VOLTCAD_STORAGE_SERVICE_TOKEN: SECRET }), /STORAGE_URL/);
  assert.deepEqual(configFromEnv({ VOLTCAD_DEV: '1', VOLTCAD_STORAGE_URL: 'http://127.0.0.1:8788', VOLTCAD_STORAGE_SERVICE_TOKEN: SECRET }).errors, []);
  assert.match(err({ VOLTCAD_BILLING: '1' }), /BILLING_DATA_FILE/);
  assert.equal(configFromEnv(full).legalDraftOk, false);
  assert.ok(createLegal().issues().some((i) => i.kind === 'draft'), 'taslak metinlerle canlı açılmaz');
});

test('yasal onay: sunucu özetleri kendi siparişinden hesaplar; kanıttaki fazladan alan saklanmaz; ödemede belge daraltılamaz', () => {
  const now = () => Date.UTC(2027, 0, 10), L = createLegal({ now });
  const fails = (code, ids, proof, o = { order: ORDER }) => assert.throws(() => L.verify('checkout', proof, o), (e) => e instanceof LegalError && e.code === code && (!ids || assert.deepEqual(e.ids, ids) === undefined));
  for (const lang of ['tr', 'en']) {
    const p = acceptAll('checkout', { order: ORDER, lang, now }).proof;
    p.docs[0].ad = 'Kişisel veri';
    const rec = L.verify('checkout', p, { order: ORDER });
    assert.ok(!JSON.stringify(rec).includes('Kişisel'));
    assert.equal(rec.receivedAt, '2027-01-10T00:00:00.000Z');
    assert.equal(rec.docs.length, 4);
  }
  const good = () => acceptAll('checkout', { order: ORDER, now }).proof;
  const edit = (id, o) => { const p = good(); Object.assign(p.docs.find((d) => d.id === id), o); return p; };
  fails('legal_mismatch', ['on-bilgilendirme'], edit('on-bilgilendirme', { filledHash: 'a'.repeat(64) }));
  fails('legal_mismatch', ['mesafeli-satis'], edit('mesafeli-satis', { version: '9.9.9' }));
  fails('legal_mismatch', ['kvkk-aydinlatma'], edit('kvkk-aydinlatma', { action: 'accept' }), { order: ORDER });
  fails('legal_mismatch', ['kvkk-aydinlatma'], edit('kvkk-aydinlatma', { context: 'signup' }));
  fails('legal_mismatch', ['mesafeli-satis'], edit('mesafeli-satis', { lang: '__proto__' }));
  fails('legal_mismatch', ['mesafeli-satis'], good(), { order: { ...ORDER, alici: { ...ORDER.alici, adres: 'Başka' } } });
  const w = good(); w.withdrawalWaiver.textHash = 'b'.repeat(64);
  fails('legal_mismatch', ['cayma-istisnasi'], w);
  // ifade çeviriyle gösterildiyse Türkçe aslın özeti aranır
  w.withdrawalWaiver.trTextHash = crypto.createHash('sha256').update(WAIVER_TEXT).digest('hex');
  assert.equal(L.verify('checkout', w, { order: ORDER }).withdrawalWaiver.textHash, 'b'.repeat(64));
  const three = good(); three.docs = three.docs.slice(1);
  fails('legal_required', null, three, { order: ORDER, ids: [] });
  for (const bad of [null, {}, { format: 'x', docs: [] }, { ...good(), docs: 'x' }, 'x']) fails('legal_required', null, bad);
  assert.throws(() => L.verify('checkout', good(), { order: { ...ORDER, kdv: '' } }), /sipariş alanı/);
  assert.deepEqual(L.pending('signup', [L.verify('signup', signupLegal())]), []);
  assert.deepEqual(L.pending('signup', [{ docs: [{ id: 'kvkk-aydinlatma', version: '0.0.1' }] }]).sort(), ['abonelik-kosullari', 'kvkk-aydinlatma']);
});

test('onayı olmayan hesap (parola sıfırlamayla doğrulandı): deneme durur, uygulama içi onayla açılır; metin sayfası', async () => {
  const s = await startServer();
  try {
    const email = 'sifir@ornek.com', password = 'yeterince-uzun-parola';
    await req(s.base, 'POST', '/v1/accounts', { body: { email, password: 'saldirganin-parolasi', legal: signupLegal() } });
    await req(s.base, 'POST', '/v1/accounts/password/forgot', { body: { email } });
    await req(s.base, 'POST', '/v1/accounts/password/reset', { body: { token: lastMail(s.mailer, 'reset', email).token, password } });
    const { access_token: token } = await loginDesktop(s, email, password);
    let r = await req(s.base, 'POST', '/v1/trial/start', { token, body: {} });
    assert.deepEqual([r.status, r.json.error, r.json.ids.length], [403, 'legal_required', 2]);
    assert.equal((await req(s.base, 'POST', '/v1/account/legal', { token, body: { proof: { ...signupLegal(), docs: [] } } })).json.error, 'legal_required');
    r = await req(s.base, 'POST', '/v1/account/legal', { token, body: { proof: signupLegal() } });
    assert.deepEqual(r.json, { legal_pending: [] });
    assert.equal((await req(s.base, 'POST', '/v1/trial/start', { token, body: {} })).status, 200);
    assert.equal((await req(s.base, 'GET', '/v1/account/export', { token })).json.account.legal.length, 1);
    const page = await req(s.base, 'GET', '/legal/kvkk-aydinlatma.html');
    assert.match(page.text, /1 yıl/);
    assert.match(page.text, /TASLAK/);
    assert.equal((await req(s.base, 'GET', '/legal/__proto__')).status, 404);
  } finally { await s.close(); }
});

test('belirteç sözleşmesi iki tarafta aynı: hizmet belirteci istemcide ve depoda geçer, yetki belirteci ikisinde de geçmez', async () => {
  const s = await startServer({ now: () => Date.now() });
  try {
    const pw = await registerAndVerify(s, 'soz@ornek.com');
    const { access_token: token } = await loginDesktop(s, 'soz@ornek.com', pw);
    const device = deviceHash('s');
    const ent = (await req(s.base, 'POST', '/v1/entitlements/activate', { token, body: { device } })).json.token;
    const svc = (await req(s.base, 'POST', '/v1/entitlements/service-token', { token, body: { audience: 'voltcad-storage', device } })).json.token;
    const verifiers = [nodeVerifier(crypto)], keys = s.keyset.jwks().keys;
    const local = (t, o = {}) => verifyServiceToken(t, { keys, issuers: [s.base], audience: 'voltcad-storage', device, verifiers, ...o }).then((r) => r.reason);
    const depo = createEd25519Verifier({ keys: Object.fromEntries(keys.map((k) => [k.kid, k.x])), issuer: s.base });
    assert.equal(await local(svc), '');
    assert.equal((await depo.verify(svc)).memberOf, null);
    assert.equal(await local(ent), 'typ');
    await assert.rejects(depo.verify(ent), /typ/);
    assert.equal(await local(svc, { issuers: ['https://baska.test'] }), 'iss');
    assert.equal(await local(svc, { audience: 'baska' }), 'aud');
    assert.equal(await local(svc, { device: 'x' }), 'device');
    assert.equal(await local(svc, { keys: [{ kid: 'baska', x: keys[0].x }] }), 'kid');
  } finally { await s.close(); }
});
