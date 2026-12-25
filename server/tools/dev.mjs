#!/usr/bin/env node
// Tek komutla yerel ortam: hesap + ödeme sunucusu ve bulut depo, yalnız 127.0.0.1. Dış hizmet, gerçek anahtar ve gerçek e-posta yok.
//   npm run dev:all                          başlat (Ctrl+C ile düzgün kapanır; veri server/.data altında kalır)
//   npm run dev:plan -- <e-posta> <kademe> [gün]   çalışan sunucuda kademe ver: standard | pro | edu | free
// Anahtarlar ilk çalıştırmada üretilir ve server/.data/dev.json dosyasında kalır (yeniden başlatınca oturum ve belirteçler geçerlidir).
// Değişkenler: VOLTCAD_PORT (8787), STORAGE_PORT (8788), VOLTCAD_DEV_DATA (server/.data), VOLTCAD_WEB_ORIGINS (http://localhost:5173)
import { fork } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeySpec } from '../src/keys.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.resolve(process.env.VOLTCAD_DEV_DATA || path.join(root, '.data'));
const port = Number(process.env.VOLTCAD_PORT || 8787), storagePort = Number(process.env.STORAGE_PORT || 8788);
const issuer = `http://127.0.0.1:${port}`, storageUrl = `http://127.0.0.1:${storagePort}`;
const secretsFile = path.join(dir, 'dev.json');

/** Yerel istek. fetch değil: ardından gelen process.exit Windows'ta süreci düşürüyor (bkz. src/shutdown.js exitProcess) */
const call = (url, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const q = http.request(url, { method, headers, agent: false }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (b) => { text += b; }).on('end', () => resolve({ ok: res.statusCode < 300, status: res.statusCode, text })).on('error', reject);
  });
  q.on('error', reject).end(body);
});

function secrets() {
  if (fs.existsSync(secretsFile)) return JSON.parse(fs.readFileSync(secretsFile, 'utf8'));
  const rnd = () => crypto.randomBytes(32).toString('base64url');
  const v = { note: 'YALNIZ YEREL GELİŞTİRME; paylaşmayın', key: generateKeySpec('dev-' + Date.now().toString(36)), dataKey: rnd(), service: rnd(), admin: rnd() };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(secretsFile, JSON.stringify(v, null, 2), { mode: 0o600 });
  return v;
}

if (process.argv[2] === 'plan') {
  const [, , , email, plan, days = '30'] = process.argv;
  if (!email || !plan || !fs.existsSync(secretsFile)) { console.error('Kullanım: npm run dev:plan -- <e-posta> <standard|pro|edu|free> [gün]  (önce npm run dev:all)'); process.exit(1); }
  let r;
  try {
    r = await call(`${issuer}/v1/admin/subscriptions`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${secrets().admin}` }, body: JSON.stringify({ email, plan, until: Date.now() + Number(days) * 86400000 }) });
  } catch { console.error(`Sunucuya ulaşılamadı: ${issuer} (önce npm run dev:all)`); process.exit(1); }
  console.log(r.ok ? `${email}: ${plan}. VoltCAD'de HESAP → Yenile.` : `Verilemedi (${r.status}): ${JSON.parse(r.text).error}`);
  process.exit(r.ok ? 0 : 1);
}

const s = secrets();
const webOrigins = process.env.VOLTCAD_WEB_ORIGINS || 'http://localhost:5173';
const pick = (re) => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VOLTCAD|STORAGE|BILLING|PADDLE|IYZICO)_/i.test(k) || re.test(k)));
const children = [];
let stopping = false;
/** Çocuklara yalnız kendi değişkenleri geçer: depo, hesap sunucusunun gizli değerlerini görmez */
function start(name, file, env) {
  const c = fork(path.join(root, file), [], { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  for (const [st, out] of [[c.stdout, process.stdout], [c.stderr, process.stderr]]) st.on('data', (b) => out.write(String(b).replace(/^(?=.)/gm, `[${name}] `)));
  c.on('exit', (code) => { if (!stopping) { console.error(`[${name}] kapandı (${code})`); stop(1); } });
  children.push(c);
}
async function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  await Promise.all(children.map((c) => new Promise((done) => {
    if (c.exitCode != null || c.signalCode != null) return done(); // sinyalle ölen çocukta exitCode null kalır
    const t = setTimeout(() => c.kill(), 10_000);
    c.on('exit', () => { clearTimeout(t); done(); });
    if (c.connected) c.send('shutdown'); else c.kill();
  })));
  process.exit(code);
}
for (const x of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(x, () => stop());
process.on('message', (m) => { if (m === 'shutdown') stop(); });

start('depo', 'storage/bin/server.mjs', { ...pick(/^$/), STORAGE_PORT: String(storagePort), STORAGE_DATA_DIR: path.join(dir, 'depo'), STORAGE_TOKEN_KEYS: JSON.stringify([{ kid: s.key.kid, x: s.key.x }]), STORAGE_TOKEN_ISSUER: issuer, STORAGE_SERVICE_TOKEN: s.service, STORAGE_CORS_ORIGINS: webOrigins });
start('hesap', 'src/main.js', { ...pick(/^(BILLING|PADDLE|IYZICO)_/i), VOLTCAD_DEV: '1', VOLTCAD_PORT: String(port), VOLTCAD_ENT_KEYS: JSON.stringify([s.key]), VOLTCAD_DATA_KEY: s.dataKey, VOLTCAD_DATA_FILE: path.join(dir, 'hesap.json'), VOLTCAD_ADMIN_TOKEN: s.admin,
  VOLTCAD_WEB_ORIGINS: webOrigins, VOLTCAD_STORAGE_URL: storageUrl, VOLTCAD_STORAGE_SERVICE_TOKEN: s.service, VOLTCAD_BILLING: '1', VOLTCAD_BILLING_DATA_FILE: path.join(dir, 'odeme.json') });

for (const [name, url] of [['hesap', `${issuer}/healthz`], ['depo', `${storageUrl}/v1/health`]]) {
  for (let i = 0; ; i++) {
    try { if ((await call(url)).ok) break; } catch { /* açılıyor */ }
    if (i >= 150) { console.error(`[${name}] açılmadı: ${url}`); await stop(1); }
    await new Promise((r) => setTimeout(r, 100));
  }
}
if (!stopping) {
  console.log(`
Yerel ortam hazır.
  Hesap aç         ${issuer}/signup   (doğrulama bağlantısı bu pencereye yazılır)
  VoltCAD'de       HESAPGELISTIRICI → Sunucu: ${issuer}
                   Genel anahtarlar: ${JSON.stringify([{ kid: s.key.kid, x: s.key.x }])}
                   BULUTAYAR → ${storageUrl}   (uygulamayı yeniden başlatın)
  Kademe ver       npm run dev:plan -- <e-posta> pro 30
  Veri             ${dir}
Ödeme sağlayıcı anahtarı tanımlı değilse satın alma kapalıdır (server/README.md "Kurulum (sandbox)"). Durdurmak için Ctrl+C.`);
  process.send?.('ready');
}
