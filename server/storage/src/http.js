// HTTP katmanı: yönlendirici, kimlik doğrulama, hız sınırı, CORS, güvenlik başlıkları.
// createStorageApp(...) saf bir işleyici döndürür: handle({method, path, query, headers, body, ip}) → {status, headers, body}
// (testler ağ açmadan doğrudan çağırır). createNodeServer(app) bunu node:http'ye bağlar.
import http from 'node:http';
import { StorageError, decodeFrame, encodeFrame } from './util.js';
import { bearer } from './auth.js';

/** Basit belirteç kovası hız sınırlayıcı (bellek içi; çok örnekli kurulumda paylaşılan depo gerekir) */
export function createRateLimiter({ capacity = 120, refillPerSec = 2, now = () => Date.now(), maxKeys = 50000 } = {}) {
  const buckets = new Map();
  return function take(key, cost = 1) {
    const t = now();
    let b = buckets.get(key);
    if (!b) {
      if (buckets.size >= maxKeys) buckets.delete(buckets.keys().next().value);
      b = { tokens: capacity, at: t };
      buckets.set(key, b);
    }
    b.tokens = Math.min(capacity, b.tokens + ((t - b.at) / 1000) * refillPerSec);
    b.at = t;
    if (b.tokens < cost) return Math.ceil((cost - b.tokens) / refillPerSec);
    b.tokens -= cost;
    return 0;
  };
}

const SEC_HEADERS = Object.freeze({
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'cross-origin-resource-policy': 'cross-origin',
});

function json(status, obj, extra = {}) { return { status, headers: { 'content-type': 'application/json; charset=utf-8', ...extra }, body: JSON.stringify(obj) }; }
function bin(status, bytes, extra = {}) { return { status, headers: { 'content-type': 'application/octet-stream', ...extra }, body: bytes }; }

function parseJsonBody(body) {
  if (!body || !body.length) return {};
  try {
    const v = JSON.parse(Buffer.from(body).toString('utf8'));
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch { throw new StorageError(400, 'BAD_JSON', 'JSON gövdesi geçersiz'); }
}

export function createStorageApp({ service, verifier, corsOrigins = [], hsts = false, limiter = createRateLimiter(), shareLimiter = createRateLimiter({ capacity: 30, refillPerSec: 0.5 }), maxJsonBytes = 256 * 1024 } = {}) {
  if (!service || !verifier) throw new Error('createStorageApp: service ve verifier gerekli');
  const allowed = new Set(corsOrigins);
  const routes = [];
  const route = (method, pattern, fn, { auth = true, raw = false } = {}) => {
    const names = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
    routes.push({ method, re, names, fn, auth, raw });
  };

  route('GET', '/v1/health', () => json(200, { ok: true, service: 'voltcad-storage', v: 1 }), { auth: false });
  route('GET', '/v1/bootstrap', async (c) => json(200, await service.bootstrap(c.claims)));
  route('PUT', '/v1/keys', async (c) => json(200, await service.putKeys(c.claims, c.json(), { replace: c.query.get('replace') === '1' })));
  route('POST', '/v1/folders', async (c) => json(201, await service.createFolder(c.claims, c.json())));
  route('PATCH', '/v1/folders/:fid', async (c) => json(200, await service.patchFolder(c.claims, c.p.fid, c.json())));
  route('DELETE', '/v1/folders/:fid', async (c) => json(200, await service.deleteFolder(c.claims, c.p.fid)));
  route('PUT', '/v1/folders/:fid/members/:uid', async (c) => json(200, await service.setMember(c.claims, c.p.fid, c.p.uid, c.json())));
  route('DELETE', '/v1/folders/:fid/members/:uid', async (c) => json(200, await service.removeMember(c.claims, c.p.fid, c.p.uid)));
  route('PUT', '/v1/projects/:pid', async (c) => {
    const { head, blob } = decodeFrame(c.body);
    return json(200, await service.putVersion(c.claims, c.p.pid, head, blob));
  }, { raw: true });
  route('PATCH', '/v1/projects/:pid', async (c) => json(200, await service.patchProject(c.claims, c.p.pid, c.json())));
  route('DELETE', '/v1/projects/:pid', async (c) => json(200, await service.deleteProject(c.claims, c.p.pid)));
  route('GET', '/v1/projects/:pid/versions', async (c) => json(200, await service.listVersions(c.claims, c.p.pid)));
  route('GET', '/v1/projects/:pid/blob', async (c) => {
    const r = await service.getBlob(c.claims, c.p.pid, c.query.get('rev') || 'head');
    return bin(200, r.bytes, { 'x-rev': String(r.rev), 'x-sha256': r.sha256 });
  });
  route('POST', '/v1/projects/:pid/shares', async (c) => json(201, await service.createShare(c.claims, c.p.pid, c.json())));
  route('GET', '/v1/projects/:pid/shares', async (c) => json(200, await service.listShares(c.claims, c.p.pid)));
  route('DELETE', '/v1/shares/:sid', async (c) => json(200, await service.deleteShare(c.claims, c.p.sid)));
  route('POST', '/v1/s/:sid/open', async (c) => {
    const wait = shareLimiter(`ip:${c.ip}`);
    if (wait) return json(429, { error: 'RATE_LIMIT', message: 'çok fazla deneme' }, { 'retry-after': String(wait) });
    const r = await service.openShare(c.p.sid, c.headers['x-share-auth']);
    return bin(200, encodeFrame(r.head, r.bytes));
  }, { auth: false });

  function cors(headers) {
    const o = headers.origin;
    if (!o || !allowed.has(o)) return {};
    return { 'access-control-allow-origin': o, vary: 'Origin', 'access-control-expose-headers': 'x-rev, x-sha256', 'access-control-max-age': '600' };
  }

  async function handle(req) {
    const headers = Object.fromEntries(Object.entries(req.headers || {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : String(v)]));
    const out = await dispatch({ ...req, headers });
    out.headers = { ...SEC_HEADERS, ...(hsts ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}), ...cors(headers), ...out.headers };
    return out;
  }

  async function dispatch(req) {
    const method = String(req.method || 'GET').toUpperCase();
    const path = String(req.path || '/');
    if (method === 'OPTIONS') {
      const c = cors(req.headers);
      if (!c['access-control-allow-origin']) return { status: 403, headers: {}, body: '' };
      return { status: 204, headers: { 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE', 'access-control-allow-headers': 'authorization, content-type, x-share-auth' }, body: '' };
    }
    let r = null, m = null, pathMatched = false;
    for (const x of routes) { const mm = x.re.exec(path); if (mm) { pathMatched = true; if (x.method === method) { r = x; m = mm; break; } } }
    if (!r) return json(pathMatched ? 405 : 404, { error: pathMatched ? 'METHOD' : 'NOT_FOUND' });
    try {
      const p = Object.create(null);
      r.names.forEach((n, i) => { p[n] = decodeURIComponent(m[i + 1]); });
      const ctx = { p, query: req.query instanceof URLSearchParams ? req.query : new URLSearchParams(req.query || ''), headers: req.headers, body: req.body || new Uint8Array(0), ip: req.ip || '?', claims: null };
      if (!r.raw && ctx.body.length > maxJsonBytes) throw new StorageError(413, 'TOO_LARGE', 'JSON gövdesi çok büyük');
      ctx.json = () => parseJsonBody(ctx.body);
      if (r.auth) {
        const tok = bearer(req.headers);
        if (!tok) throw new StorageError(401, 'UNAUTHORIZED', 'yetki belirteci gerekli');
        ctx.claims = await verifier.verify(tok);
        const wait = limiter(`u:${ctx.claims.userId}`);
        if (wait) return json(429, { error: 'RATE_LIMIT', message: 'çok fazla istek' }, { 'retry-after': String(wait) });
      } else {
        const wait = limiter(`ip:${ctx.ip}`);
        if (wait) return json(429, { error: 'RATE_LIMIT', message: 'çok fazla istek' }, { 'retry-after': String(wait) });
      }
      return await r.fn(ctx);
    } catch (e) {
      if (e instanceof URIError) return json(400, { error: 'BAD_PATH' });
      if (e instanceof StorageError) return json(e.status, { error: e.code, message: e.message, ...(e.extra || {}) }, e.status === 401 ? { 'www-authenticate': 'Bearer' } : {});
      console.error('[voltcad-storage]', e?.message || e);
      return json(500, { error: 'INTERNAL' });
    }
  }

  return { handle };
}

/** node:http sunucusu. maxBody: en büyük istek gövdesi (bayt) */
export function createNodeServer(app, { maxBody = 210 * 1024 * 1024, trustProxy = false } = {}) {
  return http.createServer((req, res) => {
    const chunks = [];
    let size = 0, aborted = false;
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > maxBody) { res.writeHead(413, { 'content-type': 'application/json' }).end('{"error":"TOO_LARGE"}'); req.resume(); return; }
    req.on('data', (c) => {
      if (aborted) return;
      size += c.length;
      if (size > maxBody) { aborted = true; res.writeHead(413, { 'content-type': 'application/json' }).end('{"error":"TOO_LARGE"}'); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', async () => {
      if (aborted) return;
      const u = new URL(req.url, 'http://localhost');
      const fwd = trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
      const out = await app.handle({ method: req.method, path: u.pathname, query: u.searchParams, headers: req.headers, body: new Uint8Array(Buffer.concat(chunks)), ip: fwd || req.socket.remoteAddress || '?' });
      const body = out.body instanceof Uint8Array ? Buffer.from(out.body.buffer, out.body.byteOffset, out.body.byteLength) : String(out.body ?? '');
      res.writeHead(out.status, { ...out.headers, 'content-length': Buffer.byteLength(body) });
      res.end(body);
    });
  });
}
