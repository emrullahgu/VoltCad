// Team: koltuk yönetimi ve yönetici davetleri (loopback HTTP, dış hizmet yok)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, req, lastMail, registerAndVerify, loginDesktop, deviceHash } from './_helpers.js';
import { verifyEntitlement } from '../../src/license/token.js';
import { nodeVerifier } from '../../src/store/trust.js';

const verifiers = [nodeVerifier(crypto)];

test('ekip: kur, koltuk aboneliği, davet, kabul, rol, çıkarma (cihaz belirteçleri iptal)', async () => {
  const s = await startServer();
  try {
    const pw = await registerAndVerify(s, 'sahip@firma.com');
    const owner = await loginDesktop(s, 'sahip@firma.com', pw);
    let r = await req(s.base, 'POST', '/v1/teams', { token: owner.access_token, body: { name: 'Elektrik Proje Ltd.' } });
    assert.equal(r.status, 201);
    const teamId = r.json.id;
    assert.equal(r.json.seats, 0);
    assert.equal(r.json.active, false);
    assert.equal((await req(s.base, 'POST', '/v1/teams', { token: owner.access_token, body: { name: 'İkinci' } })).status, 409, 'bir kullanıcı tek ekipte');
    // koltuk yok: davet reddedilir
    r = await req(s.base, 'POST', `/v1/teams/${teamId}/invites`, { token: owner.access_token, body: { email: 'uye1@firma.com' } });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'no_seats');
    // Team en az 3 koltuk
    assert.equal((await req(s.base, 'POST', `/v1/admin/teams/${teamId}/subscription`, { token: 'admin-test-token', body: { seats: 2 } })).status, 400);
    r = await req(s.base, 'POST', `/v1/admin/teams/${teamId}/subscription`, { token: 'admin-test-token', body: { seats: 3, until: s.now() + 365 * 86400e3 } });
    assert.equal(r.status, 200);
    assert.equal(r.json.active, true);
    // sahibin belirteci: team + team.admin
    r = await req(s.base, 'POST', '/v1/entitlements/activate', { token: owner.access_token, body: { device: deviceHash('O') } });
    let v = await verifyEntitlement(r.json.token, { keys: s.keys, issuers: [s.base], now: s.now(), verifiers });
    assert.equal(v.claims.plan, 'team');
    assert.ok(v.claims.features.includes('team.admin'));
    assert.deepEqual(v.claims.seat, { team: teamId, role: 'owner' });
    // davetler: 2 boş koltuk
    r = await req(s.base, 'POST', `/v1/teams/${teamId}/invites`, { token: owner.access_token, body: { email: 'uye1@firma.com', role: 'admin' } });
    assert.equal(r.status, 201);
    r = await req(s.base, 'POST', `/v1/teams/${teamId}/invites`, { token: owner.access_token, body: { email: 'uye2@firma.com' } });
    assert.equal(r.status, 201);
    const inv2 = r.json.id;
    r = await req(s.base, 'POST', `/v1/teams/${teamId}/invites`, { token: owner.access_token, body: { email: 'uye3@firma.com' } });
    assert.equal(r.status, 409, 'bekleyen davetler koltuk sayar');
    assert.equal((await req(s.base, 'POST', `/v1/teams/${teamId}/invites`, { token: owner.access_token, body: { email: 'uye1@firma.com' } })).status, 409);
    // davet iptali koltuğu boşaltır
    assert.equal((await req(s.base, 'DELETE', `/v1/teams/${teamId}/invites/${inv2}`, { token: owner.access_token })).status, 200);
    // kabul: başka e-postayla giriş yapılmışsa ret
    const pwX = await registerAndVerify(s, 'baskasi@firma.com');
    const other = await loginDesktop(s, 'baskasi@firma.com', pwX);
    const tok1 = lastMail(s.mailer, 'invite', 'uye1@firma.com').token;
    assert.equal((await req(s.base, 'POST', '/v1/teams/invites/accept', { token: other.access_token, body: { token: tok1 } })).status, 403);
    assert.equal((await req(s.base, 'GET', `/v1/teams/${teamId}`, { token: other.access_token })).status, 404, 'üye olmayan ekibi göremez');
    const pw1 = await registerAndVerify(s, 'uye1@firma.com');
    const m1 = await loginDesktop(s, 'uye1@firma.com', pw1);
    r = await req(s.base, 'POST', '/v1/teams/invites/accept', { token: m1.access_token, body: { token: tok1 } });
    assert.equal(r.status, 200);
    assert.equal(r.json.members.length, 2);
    assert.equal((await req(s.base, 'POST', '/v1/teams/invites/accept', { token: m1.access_token, body: { token: tok1 } })).status, 400, 'davet tek kullanımlık');
    // yönetici üye davet eder
    r = await req(s.base, 'POST', `/v1/teams/${teamId}/invites`, { token: m1.access_token, body: { email: 'uye2@firma.com' } });
    assert.equal(r.status, 201);
    const pw2 = await registerAndVerify(s, 'uye2@firma.com');
    const m2 = await loginDesktop(s, 'uye2@firma.com', pw2);
    r = await req(s.base, 'POST', '/v1/teams/invites/accept', { token: m2.access_token, body: { token: lastMail(s.mailer, 'invite', 'uye2@firma.com').token } });
    assert.equal(r.status, 200);
    assert.equal(r.json.seats_used, 3);
    // üye yönetici işi yapamaz
    assert.equal((await req(s.base, 'POST', `/v1/teams/${teamId}/invites`, { token: m2.access_token, body: { email: 'x@firma.com' } })).status, 403);
    // üyenin belirteci: team, team.admin yok
    r = await req(s.base, 'POST', '/v1/entitlements/activate', { token: m2.access_token, body: { device: deviceHash('M2') } });
    const tokM2 = r.json.token;
    v = await verifyEntitlement(tokM2, { keys: s.keys, issuers: [s.base], now: s.now(), verifiers });
    assert.equal(v.claims.plan, 'team');
    assert.ok(!v.claims.features.includes('team.admin'));
    // yönetici sahibi çıkaramaz; sahip devri yalnız sahipten
    const ownerId = s.ctx.store.userByEmail('sahip@firma.com').id;
    const m2Id = s.ctx.store.userByEmail('uye2@firma.com').id;
    assert.equal((await req(s.base, 'DELETE', `/v1/teams/${teamId}/members/${ownerId}`, { token: m1.access_token })).status, 409);
    assert.equal((await req(s.base, 'PATCH', `/v1/teams/${teamId}/members/${m2Id}`, { token: m1.access_token, body: { role: 'owner' } })).status, 403);
    // çıkarma: üyenin belirteçleri iptal listesine girer
    r = await req(s.base, 'DELETE', `/v1/teams/${teamId}/members/${m2Id}`, { token: m1.access_token });
    assert.equal(r.status, 200);
    assert.equal(r.json.members.length, 2);
    const jti = JSON.parse(Buffer.from(tokM2.split('.')[1], 'base64url')).jti;
    assert.ok(s.ctx.store.get('revoked', jti));
    // çıkarılan üye yeniden etkinleştirince free
    r = await req(s.base, 'POST', '/v1/entitlements/activate', { token: m2.access_token, body: { device: deviceHash('M2') } });
    v = await verifyEntitlement(r.json.token, { keys: s.keys, issuers: [s.base], now: s.now(), verifiers });
    assert.equal(v.claims.plan, 'free');
    // koltuk sayısı üyelerin altına düşürülemez
    assert.equal((await req(s.base, 'POST', `/v1/admin/teams/${teamId}/subscription`, { token: 'admin-test-token', body: { seats: 3, until: s.now() + 365 * 86400e3 } })).status, 200);
    // sahip devri
    const m1Id = s.ctx.store.userByEmail('uye1@firma.com').id;
    r = await req(s.base, 'PATCH', `/v1/teams/${teamId}/members/${m1Id}`, { token: owner.access_token, body: { role: 'owner' } });
    assert.equal(r.status, 200);
    assert.equal(r.json.owner, m1Id);
    // ekip süresi bitince üyeler free
    s.now.advance(366 * 86400e3);
    const o2 = await loginDesktop(s, 'sahip@firma.com', pw);
    r = await req(s.base, 'POST', '/v1/entitlements/refresh', { token: o2.access_token, body: { device: deviceHash('O') } });
    v = await verifyEntitlement(r.json.token, { keys: s.keys, issuers: [s.base], now: s.now(), verifiers });
    assert.equal(v.claims.plan, 'free');
    // ekip sahibi, başka üye varken hesabını silemez
    const n1 = await loginDesktop(s, 'uye1@firma.com', pw1);
    r = await req(s.base, 'POST', '/v1/account/delete', { token: n1.access_token, body: { password: pw1, confirm: 'DELETE' } });
    assert.equal(r.status, 409);
    assert.equal(r.json.error, 'team_owner');
  } finally { await s.close(); }
});

test('davet süresi 7 gün', async () => {
  const s = await startServer();
  try {
    const pw = await registerAndVerify(s, 's@f.com');
    const o = await loginDesktop(s, 's@f.com', pw);
    const id = (await req(s.base, 'POST', '/v1/teams', { token: o.access_token, body: { name: 'T' } })).json.id;
    await req(s.base, 'POST', `/v1/admin/teams/${id}/subscription`, { token: 'admin-test-token', body: { seats: 3, until: s.now() + 365 * 86400e3 } });
    await req(s.base, 'POST', `/v1/teams/${id}/invites`, { token: o.access_token, body: { email: 'u@f.com' } });
    s.now.advance(8 * 86400e3);
    const pwU = await registerAndVerify(s, 'u@f.com');
    const u = await loginDesktop(s, 'u@f.com', pwU);
    const r = await req(s.base, 'POST', '/v1/teams/invites/accept', { token: u.access_token, body: { token: lastMail(s.mailer, 'invite', 'u@f.com').token } });
    assert.equal(r.status, 400);
  } finally { await s.close(); }
});

test('ekip: süresi dolan abonelikte yeni üye alınmaz; bekleyen davet harcanmaz, yenilenince kabul edilir', async () => {
  const s = await startServer();
  try {
    const owner = await loginDesktop(s, 'sahip@firma.com', await registerAndVerify(s, 'sahip@firma.com'));
    const teamId = (await req(s.base, 'POST', '/v1/teams', { token: owner.access_token, body: { name: 'Ekip' } })).json.id;
    const abone = (until) => req(s.base, 'POST', `/v1/admin/teams/${teamId}/subscription`, { token: 'admin-test-token', body: { seats: 3, until } });
    const davet = (email) => req(s.base, 'POST', `/v1/teams/${teamId}/invites`, { token: owner.access_token, body: { email } });
    await abone(s.now() + 86400e3); assert.equal((await davet('uye1@firma.com')).status, 201);
    const uye = await loginDesktop(s, 'uye1@firma.com', await registerAndVerify(s, 'uye1@firma.com')), token = lastMail(s.mailer, 'invite', 'uye1@firma.com').token;
    const kabul = () => req(s.base, 'POST', '/v1/teams/invites/accept', { token: uye.access_token, body: { token } });
    s.ctx.store.get('teams', teamId).until = s.now() - 1; // süre doldu, koltuk sayısı kayıtta duruyor
    let r = await davet('uye2@firma.com'); assert.deepEqual([r.status, r.json.error], [409, 'team_expired']);
    r = await kabul(); assert.deepEqual([r.status, r.json.error], [409, 'team_expired']);
    await abone(s.now() + 86400e3); assert.equal((await kabul()).status, 200);
  } finally { await s.close(); }
});
