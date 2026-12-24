// HTTP katmanı: yönlendirici, kimlik doğrulama, hız sınırı, CORS, güvenlik başlıkları.
// createStorageApp(...) → {begin, handle}
//   begin({method, path, query, headers, ip})   GÖVDE OKUNMADAN: yol, belirteç ve hız sınırı denetlenir →
//       {response} (bitti; gövde okunmaz) ya da {maxBytes, upload, user, run(body)} (gövde en çok maxBytes okunur)
//   handle({..., body})                         ikisi bir arada (testler ağ açmadan doğrudan çağırır)
// createNodeServer(app) bunu node:http'ye bağlar: kimliği doğrulanmamış istemci sunucu belleğine gövde yazdıramaz.
import http from 'node:http';
import { StorageError, decodeFrame, encodeFrame, FRAME_JSON_MAX, safeEqualSecret } from './util.js';
import { bearer } from './auth.js';
import { createRateLimiter } from './ratelimit.js';

export { createRateLimiter };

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

export function createStorageApp({ service, verifier, corsOrigins = [], hsts = false, limiter = createRateLimiter(), shareLimiter = createRateLimiter({ capacity: 30, refillPerSec: 0.5 }), maxJsonBytes = 256 * 1024, serviceToken = null } = {}) {
  if (!service || !verifier) throw new Error('createStorageApp: service ve verifier gerekli');
  if (serviceToken != null && String(serviceToken).length < 32) throw new Error('createStorageApp: serviceToken en az 32 karakter olmalı');
  const allowed = new Set(corsOrigins);
  const maxUploadBytes = (service.limits?.maxBlobBytes ?? 200 * 1024 * 1024) + FRAME_JSON_MAX + 8;
  const routes = [];
  const route = (method, pattern, fn, { auth = 'user', upload = false, maxBytes = upload ? maxUploadBytes : maxJsonBytes } = {}) => {
    const names = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
    routes.push({ method, re, names, fn, auth, upload, maxBytes });
  };
  const maxOf = (c) => { const n = Number(c.query.get('max')); return Number.isFinite(n) && n > 0 ? n : null; }; // istemcinin alabileceği en büyük yanıt

  route('GET', '/v1/health', () => json(200, { ok: true, service: 'voltcad-storage', v: 1 }), { auth: 'none', maxBytes: 0 });
  route('GET', '/v1/bootstrap', async (c) => json(200, await service.bootstrap(c.claims)));
  route('PUT', '/v1/keys', async (c) => json(200, await service.putKeys(c.claims, c.json(), { replace: c.query.get('replace') === '1' })));
  route('POST', '/v1/folders', async (c) => json(201, await service.createFolder(c.claims, c.json())));
  route('PATCH', '/v1/folders/:fid', async (c) => json(200, await service.patchFolder(c.claims, c.p.fid, c.json())));
  route('DELETE', '/v1/folders/:fid', async (c) => json(200, await service.deleteFolder(c.claims, c.p.fid, { withProjects: c.query.get('projects') === '1' })));
  route('PUT', '/v1/folders/:fid/members/:uid', async (c) => json(200, await service.setMember(c.claims, c.p.fid, c.p.uid, c.json())));
  route('DELETE', '/v1/folders/:fid/members/:uid', async (c) => json(200, await service.removeMember(c.claims, c.p.fid, c.p.uid)));
  route('PUT', '/v1/projects/:pid', async (c) => {
    const { head, blob } = decodeFrame(c.body);
    return json(200, await service.putVersion(c.claims, c.p.pid, head, blob));
  }, { upload: true });
  route('PATCH', '/v1/projects/:pid', async (c) => json(200, await service.patchProject(c.claims, c.p.pid, c.json())));
  route('DELETE', '/v1/projects/:pid', async (c) => json(200, await service.deleteProject(c.claims, c.p.pid)));
  route('GET', '/v1/projects/:pid/versions', async (c) => json(200, await service.listVersions(c.claims, c.p.pid)));
  route('GET', '/v1/projects/:pid/blob', async (c) => {
    const r = await service.getBlob(c.claims, c.p.pid, c.query.get('rev') || 'head', { maxBytes: maxOf(c) });
    // sürüm ve özet gövde çerçevesinde: masaüstü çıkış kapısı özel yanıt başlıklarını iletmez
    return bin(200, encodeFrame({ rev: r.rev, sha256: r.sha256, encMeta: r.encMeta }, r.bytes));
  });
  route('POST', '/v1/projects/:pid/shares', async (c) => json(201, await service.createShare(c.claims, c.p.pid, c.json())));
  route('GET', '/v1/projects/:pid/shares', async (c) => json(200, await service.listShares(c.claims, c.p.pid)));
  route('DELETE', '/v1/shares/:sid', async (c) => json(200, await service.deleteShare(c.claims, c.p.sid)));
  route('POST', '/v1/s/:sid/open', async (c) => {
    const wait = shareLimiter(`ip:${c.ip}`);
    if (wait) return json(429, { error: 'RATE_LIMIT', message: 'çok fazla deneme' }, { 'retry-after': String(wait) });
    const r = await service.openShare(c.p.sid, c.headers['x-share-auth'], { maxBytes: maxOf(c) });
    return bin(200, encodeFrame(r.head, r.bytes));
  }, { auth: 'none', maxBytes: 4096 });
  route('DELETE', '/v1/account', async (c) => json(200, await service.deleteAccount(c.claims, c.json())));
  // hesap servisi çağrıları (STORAGE_SERVICE_TOKEN; tanımlı değilse uçlar 404)
  route('DELETE', '/v1/service/users/:uid', async (c) => json(200, await service.serviceEraseUser(c.p.uid)), { auth: 'service' });
  route('DELETE', '/v1/service/teams/:tid/members/:uid', async (c) => json(200, await service.serviceRemoveTeamMember(c.p.tid, c.p.uid)), { auth: 'service' });

  function cors(headers) {
    const o = headers.origin;
    if (!o || !allowed.has(o)) return {};
    return { 'access-control-allow-origin': o, vary: 'Origin', 'access-control-max-age': '600' };
  }

  function errorResponse(e) {
    if (e instanceof URIError) return json(400, { error: 'BAD_PATH' });
    if (e instanceof StorageError) {
      const { retryAfter, ...extra } = e.extra || {};
      return json(e.status, { error: e.code, message: e.message, ...extra }, { ...(e.status === 401 ? { 'www-authenticate': 'Bearer' } : {}), ...(retryAfter ? { 'retry-after': String(retryAfter) } : {}) });
    }
    console.error('[voltcad-storage]', e?.message || e);
    return json(500, { error: 'INTERNAL' });
  }
  const limited = (wait) => { if (wait) throw new StorageError(429, 'RATE_LIMIT', 'çok fazla istek', { retryAfter: wait }); };

  async function begin(req) {
    const headers = Object.fromEntries(Object.entries(req.headers || {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v[0] : String(v)]));
    const seal = (out) => { out.headers = { ...SEC_HEADERS, ...(hsts ? { 'strict-transport-security': 'max-age=31536000; includeSubDomains' } : {}), ...cors(headers), ...out.headers }; return out; };
    try {
      const r = await admit({ ...req, headers });
      if (r.status) return { response: seal(r) };
      return { maxBytes: r.maxBytes, upload: r.upload, user: r.ctx.claims?.userId ?? null,
        fail: (e) => seal(errorResponse(e)),
        async run(body) {
          try {
            r.ctx.body = body || new Uint8Array(0);
            if (r.ctx.body.length > r.maxBytes) throw new StorageError(413, 'TOO_LARGE', 'istek gövdesi çok büyük');
            return seal(await r.fn(r.ctx));
          } catch (e) { return seal(errorResponse(e)); }
        } };
    } catch (e) { return { response: seal(errorResponse(e)) }; }
  }

  /** Gövdesiz denetim: yanıt nesnesi ({status…}) ya da {fn, ctx, maxBytes, upload} */
  async function admit(req) {
    const method = String(req.method || 'GET').toUpperCase();
    const path = String(req.path || '');
    if (method === 'OPTIONS') {
      const c = cors(req.headers);
      if (!c['access-control-allow-origin']) return { status: 403, headers: {}, body: '' };
      return { status: 204, headers: { 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE', 'access-control-allow-headers': 'authorization, content-type, x-share-auth' }, body: '' };
    }
    if (!path.startsWith('/')) return json(400, { error: 'BAD_PATH' });
    let r = null, m = null, pathMatched = false;
    for (const x of routes) {
      if (x.auth === 'service' && !serviceToken) continue;
      const mm = x.re.exec(path);
      if (mm) { pathMatched = true; if (x.method === method) { r = x; m = mm; break; } }
    }
    if (!r) return json(pathMatched ? 405 : 404, { error: pathMatched ? 'METHOD' : 'NOT_FOUND' });
    const p = Object.create(null);
    r.names.forEach((n, i) => { p[n] = decodeURIComponent(m[i + 1]); });
    const ctx = { p, query: req.query instanceof URLSearchParams ? req.query : new URLSearchParams(req.query || ''), headers: req.headers, body: null, ip: req.ip || '?', claims: null };
    ctx.json = () => parseJsonBody(ctx.body);
    if (r.auth === 'none') limited(limiter(`ip:${ctx.ip}`));
    else {
      const tok = bearer(req.headers);
      if (!tok) throw new StorageError(401, 'UNAUTHORIZED', 'yetki belirteci gerekli');
      if (r.auth === 'service') {
        if (!safeEqualSecret(tok, serviceToken)) { limited(limiter(`svc:${ctx.ip}`)); throw new StorageError(401, 'UNAUTHORIZED', 'servis belirteci geçersiz'); }
      } else {
        ctx.claims = await verifier.verify(tok);
        service.checkToken?.(ctx.claims);
        limited(limiter(`u:${ctx.claims.userId}`));
      }
    }
    return { fn: r.fn, ctx, maxBytes: r.maxBytes, upload: r.upload };
  }

  async function handle(req) {
    const b = await begin(req);
    return b.response || b.run(req.body);
  }

  return { begin, handle };
}

/** İstek hedefi → {path, query}. new URL() KULLANILMAZ: '//' gibi hedeflerde fırlatır. Mutlak biçim (http://ad/yol) soyulur. */
export function splitTarget(target) {
  const s = String(target ?? '').replace(/^https?:\/\/[^/?#]*/i, '');
  const i = s.indexOf('?');
  return i < 0 ? { path: s, query: '' } : { path: s.slice(0, i), query: s.slice(i + 1) };
}

/**
 * İstemci adresi. hops: güvenilen ters vekil sayısı. Her vekil gördüğü adresi X-Forwarded-For'un SONUNA ekler; bu yüzden
 * sağdan hops'uncu girdi alınır. Soldaki girdileri istemci uydurabilir, kullanılmaz.
 */
export function clientIp(req, hops = 0) {
  const direct = req.socket?.remoteAddress || '?';
  if (!(hops > 0)) return direct;
  const list = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
  return list.length >= hops ? list[list.length - hops] : direct;
}

/** Gövdeyi akışta sınırlayarak oku. Boy bildirilmişse tek arabellek ayrılır (ikinci kopya yok). */
function readBody(req, maxBytes, declared, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (req.destroyed) { reject(new StorageError(400, 'ABORTED', 'istek yarıda kesildi')); return; }
    const one = declared != null ? Buffer.allocUnsafeSlow(declared) : null;
    const chunks = [];
    let size = 0, done = false;
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(timer); req.off('data', onData); fn(v); };
    const onData = (c) => {
      if (size + c.length > maxBytes || (one && size + c.length > one.length)) return end(reject, new StorageError(413, 'TOO_LARGE', 'istek gövdesi çok büyük'));
      if (one) c.copy(one, size); else chunks.push(c);
      size += c.length;
    };
    const timer = setTimeout(() => end(reject, new StorageError(408, 'TIMEOUT', 'gövde zamanında gelmedi')), timeoutMs);
    req.on('data', onData);
    req.on('end', () => { const b = one ? one.subarray(0, size) : Buffer.concat(chunks); end(resolve, new Uint8Array(b.buffer, b.byteOffset, b.byteLength)); });
    req.on('close', () => end(reject, new StorageError(400, 'ABORTED', 'istek yarıda kesildi')));
    req.on('error', (e) => end(reject, new StorageError(400, 'ABORTED', e?.message)));
  });
}

/**
 * node:http sunucusu.
 *   trustProxy          güvenilen ters vekil sayısı (clientIp)
 *   maxInflightBytes    aynı anda bellekte tutulan yükleme gövdelerinin toplamı; aşılırsa 503 (Retry-After)
 *   maxUploadsPerUser   kullanıcı başına eşzamanlı yükleme; aşılırsa 429
 */
export function createNodeServer(app, { trustProxy = 0, maxInflightBytes = 512 * 1024 * 1024, maxUploadsPerUser = 2, uploadTimeoutMs = 15 * 60000, jsonTimeoutMs = 30000, idleTimeoutMs = 120000 } = {}) {
  let inflight = 0;
  const perUser = new Map();

  function send(req, res, out) {
    if (res.headersSent || res.destroyed) return;
    const body = out.body instanceof Uint8Array ? Buffer.from(out.body.buffer, out.body.byteOffset, out.body.byteLength) : Buffer.from(String(out.body ?? ''));
    const headers = { ...out.headers, 'content-length': body.length };
    if (req.complete) { res.writeHead(out.status, headers); res.end(body); return; }
    // gövde okunmadan yanıt: istemci yanıtı görebilsin diye kısa süre boşa oku, sonra bağlantıyı kapat
    res.writeHead(out.status, { ...headers, connection: 'close' });
    res.write(body);
    let left = 4 * 1024 * 1024;
    const fin = () => { clearTimeout(tm); res.end(); };
    const cut = () => { fin(); req.destroy(); };
    const tm = setTimeout(cut, 2000);
    req.on('data', (c) => { left -= c.length; if (left < 0) cut(); });
    req.on('end', fin);
    req.on('close', fin);
    req.resume();
  }

  async function serve(req, res) {
    const { path, query } = splitTarget(req.url);
    const b = await app.begin({ method: req.method, path, query, headers: req.headers, ip: clientIp(req, trustProxy) });
    if (b.response) return send(req, res, b.response);
    const cl = req.headers['content-length'];
    const declared = cl != null ? Number(cl) : null;
    if (declared != null && !(declared <= b.maxBytes)) return send(req, res, b.fail(new StorageError(413, 'TOO_LARGE', 'istek gövdesi çok büyük')));
    let reserved = 0;
    if (b.upload) {
      const need = declared ?? b.maxBytes;
      const mine = perUser.get(b.user) || 0;
      if (mine >= maxUploadsPerUser) return send(req, res, b.fail(new StorageError(429, 'BUSY', 'aynı anda çok fazla yükleme', { retryAfter: 5 })));
      if (inflight > 0 && inflight + need > maxInflightBytes) return send(req, res, b.fail(new StorageError(503, 'BUSY', 'sunucu meşgul', { retryAfter: 10 })));
      reserved = need;
      inflight += need;
      perUser.set(b.user, mine + 1);
    }
    try {
      let body;
      try { body = await readBody(req, b.maxBytes, declared, b.upload ? uploadTimeoutMs : jsonTimeoutMs); } catch (e) { return send(req, res, b.fail(e)); }
      send(req, res, await b.run(body));
    } finally {
      if (b.upload) {
        inflight -= reserved;
        const n = (perUser.get(b.user) || 1) - 1;
        if (n > 0) perUser.set(b.user, n); else perUser.delete(b.user);
      }
    }
  }

  const server = http.createServer((req, res) => {
    req.on('error', () => { /* istemci koptu */ });
    res.on('error', () => { /* istemci koptu */ });
    // hiçbir istek süreci düşüremez: beklenmeyen hata 500 olur
    serve(req, res).catch((e) => {
      console.error('[voltcad-storage]', e?.message || e);
      try { send(req, res, { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' }, body: '{"error":"INTERNAL"}' }); } catch { res.destroy(); }
    });
  });
  server.headersTimeout = 20000;
  server.requestTimeout = uploadTimeoutMs;
  server.timeout = idleTimeoutMs; // hareketsiz bağlantı
  return server;
}
