#!/usr/bin/env node
// YALNIZ YEREL GELİŞTİRME: Ed25519 geliştirme anahtarı ve deneme hizmet belirteci üretir (gerçek hesap servisi Ü6.1/Ü6.2).
// Anahtar STORAGE_DATA_DIR/dev-signing-key.json dosyasında (0600) tutulur; üretimde ASLA kullanılmaz.
//   node bin/dev-token.mjs [--sub kullanici1] [--plan pro|team] [--team ekip1] [--role admin] [--minutes 60]
import fs from 'node:fs';
import path from 'node:path';
import { generateKeyPairSync, createPrivateKey, sign } from 'node:crypto';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith('--') ? [...a, [x.slice(2), all[i + 1]]] : a), []));
const dir = path.resolve(process.env.STORAGE_DATA_DIR || './data');
const file = path.join(dir, 'dev-signing-key.json');
fs.mkdirSync(dir, { recursive: true });
let rec;
if (fs.existsSync(file)) rec = JSON.parse(fs.readFileSync(file, 'utf8'));
else {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  rec = { kid: 'dev-' + Date.now().toString(36), pub: publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url'), priv: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
  fs.writeFileSync(file, JSON.stringify(rec), { mode: 0o600 });
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const payload = { iss: 'voltcad-dev', aud: ['voltcad-storage'], sub: args.sub || 'gelistirici', plan: args.plan || 'pro', features: ['cloud.storage'], iat: now, exp: now + Math.min(60, Number(args.minutes) || 60) * 60 };
if (args.team) payload.seat = payload.member = { team: args.team, role: args.role || 'member' };
const head = b64({ alg: 'EdDSA', typ: 'vc-svc+jwt', kid: rec.kid });
const body = b64(payload);
const sig = sign(null, Buffer.from(`${head}.${body}`), createPrivateKey(rec.priv)).toString('base64url');
console.log('# Sunucu için:');
console.log(`STORAGE_TOKEN_KEYS='${JSON.stringify({ [rec.kid]: rec.pub })}'`);
console.log(`STORAGE_TOKEN_ISSUER='${payload.iss}'`);
console.log('# Deneme belirteci (VoltCAD: BULUTBELIRTEC komutuna yapıştırın; yalnız bellekte tutulur):');
console.log(`${head}.${body}.${sig}`);
