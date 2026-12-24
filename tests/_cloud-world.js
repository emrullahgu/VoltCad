// Bulut depo testlerinin ortak dünyası: aynı süreçte depo sunucusu (server/storage) + sahte taşıyıcı. Ağ açılmaz.
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { createMetaStore } from '../server/storage/src/meta.js';
import { createMemoryStore } from '../server/storage/src/blobstore.js';
import { createStorageService } from '../server/storage/src/service.js';
import { createStorageApp, createRateLimiter } from '../server/storage/src/http.js';
import { createEd25519Verifier } from '../server/storage/src/auth.js';
import { createCloudClient } from '../src/cloud/client.js';
import { createCloudSession } from '../src/cloud/session.js';
import { utf8, fromUtf8 } from '../src/cloud/format.js';

const ISSUER = 'https://hesap.test';
export const BASE = 'https://depo.test';

// Masaüstü çıkış kapısının (electron/ipc/egress.cjs doRequest) ilettiği yanıt başlıkları — başka hiçbiri istemciye ulaşmaz
const DESKTOP_HEADERS = ['content-type', 'content-length', 'etag', 'last-modified', 'cache-control'];

export async function world() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const kid = 'k';
  const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('base64url');
  const tokenFor = (payload) => {
    const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const h = b({ alg: 'EdDSA', typ: 'vc-svc+jwt', kid }), p = b({ iss: ISSUER, aud: 'voltcad-storage', iat: now, exp: now + 600, plan: 'pro', ...payload });
    return `${h}.${p}.${sign(null, Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`;
  };
  const meta = await createMetaStore();
  const blobs = createMemoryStore();
  const service = createStorageService({ meta, blobs });
  const app = createStorageApp({ service, verifier: createEd25519Verifier({ keys: { [kid]: pub }, issuer: ISSUER }), limiter: createRateLimiter({ capacity: 1e6, refillPerSec: 1e6 }) });
  const sent = [];
  const gate = { before: null }; // test kancası: isteği iptal et / geciktir
  const send = async (req) => {
    await gate.before?.(req);
    sent.push(req);
    const u = new URL(req.url);
    assert.equal(u.origin, BASE, 'istek yalnız yapılandırılmış depo kökenine gider');
    assert.equal(req.target, 'voltcad-cloud', 'her istek çıkış kapısı hedefi taşır');
    const body = req.body == null ? new Uint8Array(0) : typeof req.body === 'string' ? utf8(req.body) : req.body;
    const r = await app.handle({ method: req.method, path: u.pathname, query: u.search.slice(1), headers: req.headers, body, ip: '127.0.0.1' });
    const bytes = typeof r.body === 'string' ? utf8(r.body) : r.body;
    return { ok: r.status < 400, status: r.status, headers: { get: (n) => (DESKTOP_HEADERS.includes(n.toLowerCase()) ? r.headers[n.toLowerCase()] ?? null : null) }, json: async () => JSON.parse(fromUtf8(bytes)), arrayBuffer: async () => bytes.slice().buffer };
  };
  const sessionFor = (payload, opts = {}) => { const client = createCloudClient({ baseUrl: BASE, send, token: async () => tokenFor(payload) }); return { client, s: createCloudSession({ client, ...opts }) }; };
  return { gate, service, meta, blobs, sent, send, sessionFor, tokenFor };
}
