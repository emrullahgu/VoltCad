// Test yardımcıları: geçici Ed25519 anahtarı, belirteç üretimi, bellek içi uygulama.
import { generateKeyPairSync, sign, randomBytes } from 'node:crypto';
import { createMetaStore } from '../src/meta.js';
import { createMemoryStore } from '../src/blobstore.js';
import { createStorageService } from '../src/service.js';
import { createStorageApp, createRateLimiter } from '../src/http.js';
import { createEd25519Verifier } from '../src/auth.js';
import { encodeFrame } from '../src/util.js';

export const ISSUER = 'https://hesap.example';

export function makeSigner(kid = 'k1') {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url');
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  function token(payload = {}, head = {}) {
    const now = Math.floor(Date.now() / 1000);
    const h = b64({ alg: 'EdDSA', typ: 'vc-svc+jwt', kid, ...head });
    const p = b64({ iss: ISSUER, aud: 'voltcad-storage', iat: now, exp: now + 3600, plan: 'pro', features: [], ...payload });
    return `${h}.${p}.${sign(null, Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
  }
  return { kid, pub, token, privateKey };
}

export const newId = () => randomBytes(16).toString('base64url');
export const fakeOpaque = (n = 24) => randomBytes(n).toString('base64url');
export const bundle = () => ({ v: 2, kdf: { alg: 'PBKDF2-SHA512', iter: 600000, salt: fakeOpaque(16) }, pub: fakeOpaque(91), encPriv: fakeOpaque(160) });

export async function makeApp({ limits = {}, quotas = {}, now, corsOrigins = ['https://app.example'], limiter, serviceToken = null } = {}) {
  const signer = makeSigner();
  const meta = await createMetaStore();
  const blobs = createMemoryStore();
  const audit = [];
  const service = createStorageService({ meta, blobs, limits, quotas, now, onAudit: (e) => audit.push(e) });
  const verifier = createEd25519Verifier({ keys: { [signer.kid]: signer.pub }, issuer: ISSUER });
  const app = createStorageApp({ service, verifier, corsOrigins, serviceToken, limiter: limiter || createRateLimiter({ capacity: 10000, refillPerSec: 1000 }) });
  const call = async (method, path, { token, body, headers = {}, ip = '1.2.3.4' } = {}) => {
    const [p, q = ''] = path.split('?');
    let raw = body;
    if (body && !(body instanceof Uint8Array)) raw = new TextEncoder().encode(JSON.stringify(body));
    const r = await app.handle({ method, path: p, query: q, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: raw, ip });
    let json = null;
    if (typeof r.body === 'string' && r.headers['content-type']?.startsWith('application/json')) json = JSON.parse(r.body);
    return { ...r, json };
  };
  const put = (tok, pid, head, blob) => call('PUT', `/v1/projects/${pid}`, { token: tok, body: encodeFrame(head, blob) });
  return { signer, meta, blobs, service, app, call, put, audit };
}
