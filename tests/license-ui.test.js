// Hesap pencereleri (src/ext/license.js) GERÇEK çıkış kapısı ve diyalog sırasıyla (src/ext/privacy.js queuedDlg), gerçek yerel
// hesap sunucusuyla: pencereden başlatılan ağ işlemi önizlemede kilitlenmez, sonuç görünür. Tek #dlg ve main.js openDlg
// davranışı (kapanma olayı sonraki görevde) taklit edilir.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, req, registerAndVerify, lastMail } from '../server/tests/_helpers.js';
import { totp } from '../server/src/totp.js';
import { setHost, registry, cloudToken } from '../src/ext-api.js';
import { peekClaims } from '../src/license/token.js';
import { budget } from './_env.js';

const wide = { capacity: 1000, perMs: 1000 };
const s = await startServer({ now: () => Date.now(), config: { rateRules: { login_account: wide, login_ip: wide, register_ip: wide, email_send: wide, mfa: wide, token: wide } } });
after(() => s.close());

class El {
  constructor(tag, attrs = {}, kids = []) {
    this.tag = tag; this.attrs = {}; this.kids = []; this.style = {}; this.listeners = {}; this.value = ''; this.open = false; this.classList = { contains: () => false, add() {}, remove() {} };
    for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) (this.listeners[k.slice(2)] ||= []).push(v); else if (k === 'value') this.value = v; else this.attrs[k] = v; }
    this.append(...kids);
  }
  append(...x) { for (const c of x.flat()) if (c != null && c !== false) this.kids.push(c); }
  replaceChildren(...x) { this.kids = []; this.append(...x); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  fire(t) { for (const f of this.listeners[t] || []) f({ preventDefault() {}, target: this }); }
  set textContent(v) { this.kids = [String(v)]; }
  get textContent() { return this.kids.map((k) => (k instanceof El ? k.textContent : String(k))).join(' '); }
  *walk() { yield this; for (const k of this.kids) if (k instanceof El) yield* k.walk(); }
  all(tag) { return [...this.walk()].filter((e) => e.tag === tag); }
  get isConnected() { return dlg.kids.includes(this); }
  showModal() { this.open = true; }
  close() { if (this.open) { this.open = false; setTimeout(() => this.onclose?.(), 0); } }
}
const h = (tag, attrs, ...kids) => new El(tag, attrs, kids);
const dlg = new El('dialog');
const openDlg = (build) => { dlg.replaceChildren(); return new Promise((resolve) => { const f = h('form'); build(f, resolve, () => dlg.close()); dlg.append(f); dlg.onclose = () => resolve(null); dlg.showModal(); }); };

const store = new Map([['voltcad.license.dev', JSON.stringify({ issuer: s.base, keys: s.keys.map((k) => ({ kid: k.kid, x: k.x })) })]]);
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.location = { origin: 'app://local', pathname: '/', search: '', hash: '', href: 'app://local/' };
globalThis.document = { getElementById: (id) => (id === 'dlg' ? dlg : null), createElement: (tag) => new El(tag), head: { appendChild() {}, append() {} } };
// sahte masaüstü köprüsü: egress.fetch gerçek ağ (loopback), license.* sahte giriş akışı
const ipc = [];
let onAuthOpen = null, authDone = null;
const saved = { files: [], cache: null };
const device = crypto.createHash('sha256').update('voltcad-device-v1:ui').digest('base64url');
const desktop = {
  async call(ns, method, p) {
    ipc.push(`${ns}.${method}`);
    if (ns === 'egress' && method === 'fetch') {
      const r = await fetch(p.url, { method: p.method, headers: p.headers, body: p.body || undefined });
      return { ok: r.ok, status: r.status, url: r.url, headers: Object.fromEntries(r.headers), body: new Uint8Array(await r.arrayBuffer()) };
    }
    if (ns !== 'license') return undefined;
    if (method === 'deviceId') return { device };
    if (method === 'load') return { data: saved.cache };
    if (method === 'save') { saved.cache = p.data; return {}; }
    if (method === 'clear') { saved.cache = null; return {}; }
    if (method === 'authStart') return { id: 'f1', redirectUri: 'http://127.0.0.1:50001/callback' };
    if (method === 'authOpen') { onAuthOpen?.(p.url); return {}; }
    if (method === 'authWait') return new Promise((r) => { authDone = r; });
    if (method === 'authCancel') { authDone?.({ error: 'cancelled' }); return {}; }
    return undefined;
  },
  on() {}, async saveFile(o) { saved.files.push(o); },
};
globalThis.window = { desktop };
const toasts = [];
setHost({ h, openDlg, toast: (m, e) => toasts.push([m, !!e]), app: {}, editor: { run() {} } });
const { manager, signIn, accountDialog } = await import('../src/ext/license.js');
const { gate, audit } = await import('../src/ext/privacy.js');
await manager.init();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const title = () => (dlg.open ? dlg.all('h2')[0]?.textContent : null);
async function until(fn, what) { const end = Date.now() + budget(8000); for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error(`beklenen olmadı: ${what} (açık: ${title()}; iletiler: ${JSON.stringify(toasts.slice(-3))})`); await sleep(5); } }
const dialog = (re) => until(() => re.test(title() || '') && dlg, String(re));
const button = (re) => dlg.all('button').find((b) => re.test(b.textContent));
async function click(re) { const b = button(re); assert.ok(b, `düğme yok: ${re} (${title()})`); b.fire('click'); await sleep(0); }
/** Önizlemeleri onayla; istenen pencere açılınca döner. Dönüş: onaylanan önizleme metinleri */
async function approveUntil(re) {
  const seen = [];
  await until(() => {
    if (/^Gönderim önizlemesi$/.test(title() || '')) { seen.push(dlg.textContent); button(/^Gönder$/).fire('click'); return false; }
    return typeof re === 'function' ? re() : re.test(title() || '');
  }, String(re));
  return seen;
}
/** Sistem tarayıcısında giriş */
async function browserLogin(url, email, password) {
  const u = new URL(url);
  const page = await req(s.base, 'GET', u.pathname + u.search);
  const f = { req: /name="req" value="([^"]+)"/.exec(page.text)[1], csrf: /name="csrf" value="([^"]+)"/.exec(page.text)[1] };
  const r = await req(s.base, 'POST', '/oauth/login', { form: { ...f, email, password } });
  authDone(Object.fromEntries(new URL(r.headers.get('location')).searchParams));
}
const openFromAccount = async (re) => { accountDialog(); await click(re); };
const EMAIL = 'arayuz@ornek.com', PASSWORD = 'arayuz-uzun-parolasi';

test('giriş: rıza tarayıcıdan ÖNCE sorulur; Esc akışı iptal eder ve düğme yeniden çalışır; giriş tamamlanır', async () => {
  await registerAndVerify(s, EMAIL, PASSWORD);
  let p = signIn();
  await dialog(/Veri gönderme izni/);
  assert.ok(!ipc.includes('license.authStart'), 'rıza verilmeden tarayıcı açılmaz');
  assert.match(dlg.textContent, /Parolanız uygulamaya girilmez/);
  assert.equal(await signIn(), false);
  assert.match(toasts.at(-1)[0], /zaten sürüyor/, 'sessizce yok sayılmaz');
  await click(/^İzin verme$/);
  assert.equal(await p, false);
  assert.ok(!ipc.includes('license.authStart'));

  p = signIn();
  await dialog(/Veri gönderme izni/);
  await click(/^İzin ver$/);
  await dialog(/Tarayıcıda giriş/);
  dlg.close(); // Esc
  assert.equal(await p, false);
  assert.ok(ipc.includes('license.authCancel'));

  onAuthOpen = (url) => { setTimeout(() => browserLogin(url, EMAIL, PASSWORD), 80); };
  p = signIn();
  const seen = await approveUntil(() => toasts.some(([m]) => /Giriş yapıldı/.test(m)));
  assert.equal(await p, true);
  assert.equal(manager.state().signedIn, true);
  assert.equal(manager.state().status, 'valid');
  assert.ok(seen.length >= 3, 'her gönderimde önizleme');
  await sleep(60);
  assert.equal(title(), null, 'bekleme penceresi açık kalmaz');
});

test('bulut belirteci: yalnız depoya özel hizmet belirteci verilir, önbellekten gelir, istenince yenilenir; iptal ayrı bildirilir', async () => {
  const settle = async (p) => { let r = null; p.then((v) => { r = { v }; }, (e) => { r = { e }; }); await approveUntil(() => r); if (r.e) throw r.e; return r.v; };
  const t1 = await settle(cloudToken());
  const c = peekClaims(t1);
  assert.deepEqual([c.aud, c.exp - c.iat, c.dev], ['voltcad-storage', 600, device]);
  assert.notEqual(t1, manager.token);
  const n = ipc.length;
  assert.equal(await cloudToken(), t1, 'yeniden istenmez, önizleme açılmaz');
  assert.equal(ipc.length, n);
  assert.notEqual(await settle(cloudToken({ refresh: true })), t1);
  const p = cloudToken({ refresh: true, strict: true });
  p.catch(() => {});
  await dialog(/Gönderim önizlemesi/);
  await click(/Vazgeç/);
  await assert.rejects(p, (e) => e.code === 'CANCELLED');
});

test('yasal onay sunucuda eksikse deneme başlatırken uygulamada istenir; vazgeçilirse deneme başlamaz', async () => {
  const u = s.ctx.store.userByEmail(EMAIL);
  u.legal = [];
  const openTrial = async () => { accountDialog(); await click(/denemeyi başlat/); await approveUntil(/Hesap açmadan önce/); };
  await openTrial();
  await click(/^Vazgeç$/);
  await until(() => /onaylanmadı/.test(toasts.at(-1)?.[0] || ''), 'vazgeçme iletisi');
  assert.equal(u.trial, null);
  await openTrial();
  for (const b of dlg.all('input')) { b.checked = true; b.fire('change'); }
  await click(/Onayla ve devam et/);
  await approveUntil(() => u.trial && /deneme başladı/.test(toasts.at(-1)?.[0] || ''));
  assert.deepEqual(u.legal.flatMap((r) => r.docs.map((d) => d.id)), ['abonelik-kosullari', 'kvkk-aydinlatma']);
});

test('MFA kurulumu pencereden yapılır: anahtar ve kurtarma kodları kullanıcıya gösterilir', async () => {
  await openFromAccount(/İki adımlı doğrulama/);
  await approveUntil(/İki adımlı doğrulama \(TOTP\)/);
  await click(/^Başlat$/);
  await approveUntil(() => dlg.open && dlg.all('pre')[0] && /anahtarı ekleyin/.test(dlg.textContent));
  const secret = dlg.all('pre')[0].textContent;
  assert.match(secret, /^[A-Z2-7]{32}$/);
  // yanlış kod: aynı anahtarla yeniden
  const right = totp(secret), wrong = right === '111111' ? '222222' : '111111';
  dlg.all('input')[0].value = wrong;
  await click(/^Onayla$/);
  await approveUntil(() => toasts.at(-1)?.[1] && dlg.open && /anahtarı ekleyin/.test(dlg.textContent));
  assert.equal(dlg.all('pre')[0].textContent, secret);
  dlg.all('input')[0].value = totp(secret);
  await click(/^Onayla$/);
  await approveUntil(/Kurtarma kodları/);
  assert.equal(dlg.all('pre')[0].textContent.split('\n').length, 10);
  assert.equal(s.ctx.store.userByEmail(EMAIL).mfa.enabled, true);
  await click(/kaydettim/);
  // açıkken: parola alanı yok, tarayıcı sayfasına bağlantı
  await openFromAccount(/İki adımlı doğrulama/);
  await approveUntil(/İki adımlı doğrulama \(TOTP\)/);
  assert.equal(dlg.all('input').length, 0);
  assert.equal(dlg.all('a')[0].attrs.href, s.base + '/account/mfa');
  dlg.close();
});

test('Verilerim: onay geri alınır / verilir, döküm iner, hesap silme tarayıcı sayfasında; hiçbir pencerede parola yok', async () => {
  await openFromAccount(/Verilerim/);
  await approveUntil(/Verilerim/);
  assert.equal(dlg.all('input').length, 0);
  assert.deepEqual(dlg.all('a').map((a) => a.attrs.href), [s.base + '/account/email', s.base + '/account/delete']);
  const granted = () => s.ctx.store.userByEmail(EMAIL).consents.marketing.granted;
  assert.equal(granted(), false);
  await click(/^Onay ver$/);
  await approveUntil(() => /Verilerim/.test(title() || '') && button(/Onayımı geri al/));
  assert.equal(granted(), true);
  await click(/Onayımı geri al/);
  await approveUntil(() => /Verilerim/.test(title() || '') && button(/^Onay ver$/));
  assert.equal(granted(), false);
  await click(/Dökümü indir/);
  await approveUntil(() => saved.files.length === 1);
  assert.equal(JSON.parse(saved.files[0].data).account.email, EMAIL);
});

test('ekip: kur, davet, rol değiştir, sahipliği devret (onaylı)', async () => {
  registry.actions.teamadmin();
  await dialog(/^Team$/);
  dlg.all('input')[0].value = 'Proje Ltd.';
  await click(/Ekip kur/);
  await approveUntil(/Team: Proje/);
  const tm = s.ctx.store.all('teams')[0];
  s.ctx.teams.applyTeamSubscription({ teamId: tm.id, seats: 3, until: Date.now() + 30 * 86400000 });
  dlg.all('input')[0].value = 'uye@ornek.com';
  await click(/Davet et/);
  await approveUntil(() => /Davet bekliyor/.test(dlg.open ? dlg.textContent : ''));
  assert.ok(lastMail(s.mailer, 'invite', 'uye@ornek.com'));
  await registerAndVerify(s, 'uye@ornek.com', PASSWORD);
  const uid = s.ctx.store.userByEmail('uye@ornek.com').id;
  tm.members[uid] = 'member';
  dlg.close();
  await sleep(10);
  registry.actions.teamadmin();
  await approveUntil(/Team: Proje/);
  const sel = dlg.all('select')[0];
  sel.value = 'admin'; sel.fire('change');
  await approveUntil(() => tm.members[uid] === 'admin' && /Team: Proje/.test(title() || ''));
  await click(/Sahipliği devret/);
  await dialog(/Sahipliği devret/);
  await click(/Vazgeç/);
  await dialog(/Team: Proje/);
  assert.notEqual(tm.owner, uid);
  await click(/Sahipliği devret/);
  await dialog(/Sahipliği devret/);
  await click(/^Devret$/);
  await approveUntil(() => tm.owner === uid && /Team: Proje/.test(title() || ''));
  assert.equal(button(/Sahipliği devret/), undefined, 'artık sahip değil');
  dlg.close();
});

test('bu cihaz pencereden kaldırılınca yetki hemen düşer; önizleme iptal edilirse pencere geri gelir', async () => {
  assert.equal(manager.state().ok, true);
  await openFromAccount(/Cihazlar/);
  await approveUntil(/^Cihazlar$/);
  assert.match(dlg.textContent, /bu cihaz/);
  await click(/^Kaldır$/);
  await dialog(/Gönderim önizlemesi/);
  await click(/Vazgeç/);
  await dialog(/^Cihazlar$/);
  assert.equal(manager.state().ok, true);
  await click(/^Kaldır$/);
  await approveUntil(() => /^Cihazlar$/.test(title() || '') && /kaldırıldı/.test(dlg.textContent));
  assert.equal(manager.state().status, 'revoked');
  assert.ok(!JSON.stringify(audit.list()).includes(PASSWORD));
  assert.equal(gate.hasConsent('voltcad-account'), true);
});

test('sunucunun makine kodları kullanıcıya cümleyle gösterilir; ücretsiz hesapta cihaz sınırı "0" görünmez', async () => {
  dlg.close();
  await sleep(10);
  registry.actions.teamadmin();
  await approveUntil(/Team: Proje/);
  s.ctx.store.all('teams')[0].seats = 9;
  for (const [email, want] of [['', /Geçerli bir e-posta/], ['uye@ornek.com', /zaten ekipte/]]) {
    toasts.length = 0;
    dlg.all('input')[0].value = email; // boş alan
    await click(/Davet et/);
    await approveUntil(() => toasts.length && /Team: Proje/.test(title() || ''));
    assert.match(toasts[0][0], want);
  }
  const orig = s.ctx.entitlements.listDevices;
  s.ctx.entitlements.listDevices = () => { throw new Error('beklenmeyen'); };
  toasts.length = 0;
  dlg.close();
  await sleep(10);
  await openFromAccount(/Cihazlar/);
  await approveUntil(() => toasts.length > 0);
  assert.match(toasts[0][0], /tamamlayamadı \(server_error\)/);
  s.ctx.entitlements.listDevices = orig;
  s.ctx.store.all('teams')[0].until = 1;
  const me = s.ctx.store.userByEmail(EMAIL);
  Object.assign(me, { subscription: null, grant: null, trial: null });
  await openFromAccount(/Cihazlar/);
  await approveUntil(/^Cihazlar$/);
  assert.match(dlg.textContent, /Etkin cihaz: \d+ \/ \(sınırsız\)/);
  dlg.close();
});
