// Küçük HTTP katmanı (node:http, bağımlılık yok): yönlendirici, gövde ayrıştırma (JSON / form, boyut sınırı), güvenlik
// başlıkları, CORS (yalnız yapılandırılmış web kökenleri), çerez okuma.
export class HttpError extends Error {
  constructor(status, error, description = '', extra = {}) { super(description || error); this.status = status; this.error = error; this.description = description; this.extra = extra; }
}

export function createRouter() {
  const routes = [];
  function add(method, pattern, handler) {
    const names = [];
    const re = new RegExp('^' + pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\:/g, ':').replace(/:([a-zA-Z_]+)/g, (_, n) => { names.push(n); return '([^/]+)'; }) + '$');
    routes.push({ method, re, names, handler });
  }
  function match(method, path) {
    let pathHit = false;
    for (const r of routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      pathHit = true;
      if (r.method !== method) continue;
      const params = {};
      r.names.forEach((n, i) => { params[n] = decodeURIComponent(m[i + 1]); });
      return { handler: r.handler, params };
    }
    return pathHit ? { methodNotAllowed: true } : null;
  }
  return { add, match, get: (p, h) => add('GET', p, h), post: (p, h) => add('POST', p, h), del: (p, h) => add('DELETE', p, h), patch: (p, h) => add('PATCH', p, h) };
}

export function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0, over = false;
    const chunks = [];
    req.on('data', (c) => {
      if (over) return; // fazlası okunup atılır (yanıt gönderilebilsin diye bağlantı koparılmaz)
      size += c.length;
      if (size > limit) { over = true; chunks.length = 0; reject(new HttpError(413, 'payload_too_large')); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (over) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      try {
        if (ct === 'application/json') { const j = JSON.parse(raw); resolve(j && typeof j === 'object' && !Array.isArray(j) ? j : {}); return; }
        if (ct === 'application/x-www-form-urlencoded') { resolve(Object.fromEntries(new URLSearchParams(raw))); return; }
      } catch { reject(new HttpError(400, 'invalid_request', 'Gövde ayrıştırılamadı')); return; }
      reject(new HttpError(415, 'unsupported_media_type'));
    });
    req.on('error', reject);
  });
}

export function parseCookies(header) {
  const out = Object.create(null);
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k) out[k] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-site',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
});

export function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  const isStr = typeof body === 'string';
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    'Cache-Control': 'no-store',
    'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    ...headers,
  });
  res.end(isStr ? body : JSON.stringify(body));
}
export const html = (res, status, body, headers = {}) => send(res, status, body, { 'Content-Type': 'text/html; charset=utf-8', ...headers });
export const redirect = (res, location, headers = {}) => { if (res.headersSent) return; res.writeHead(302, { ...SECURITY_HEADERS, 'Cache-Control': 'no-store', Location: location, ...headers }); res.end(); };

export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
