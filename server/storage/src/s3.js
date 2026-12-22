// S3 uyumlu nesne deposu bağdaştırıcısı (bağımlılıksız; AWS Signature Version 4).
// Gizli anahtarlar yalnız ortam değişkenlerinden gelir (bkz. src/config.js); koda ya da günlüğe yazılmaz.
import { createHash, createHmac } from 'node:crypto';
import { KEY_RE } from './blobstore.js';

const sha256hex = (b) => createHash('sha256').update(b).digest('hex');
const hmac = (k, s) => createHmac('sha256', k).update(s).digest();
export const EMPTY_SHA256 = sha256hex('');

/** RFC 3986 kodlaması (S3 yolu: '/' korunur, bölüm başına) */
export const uriEncode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** "20150830T123600Z" */
export const amzDate = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/**
 * SigV4 imzası. headers: imzalanacak başlıkların TAMAMI (host ve x-amz-date dahil).
 * → {authorization, canonicalRequest, stringToSign}
 */
export function signV4({ method, path, query = '', headers, payloadHash, region, service, accessKeyId, secretAccessKey, date }) {
  const names = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim().replace(/\s+/g, ' ')]));
  const canonicalHeaders = names.map((n) => `${n}:${lower[n]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalQuery = query ? query.split('&').map((kv) => kv.split('=').map((x) => uriEncode(decodeURIComponent(x ?? ''))))
    .map(([k, v = '']) => [k, v]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&') : '';
  const canonicalRequest = [method, path, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const day = date.slice(0, 8);
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', date, scope, sha256hex(canonicalRequest)].join('\n');
  const kSigning = hmac(hmac(hmac(hmac('AWS4' + secretAccessKey, day), region), service), 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');
  return { authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`, canonicalRequest, stringToSign };
}

/**
 * S3 deposu. endpoint: "https://s3.eu-central-1.amazonaws.com" ya da "http://127.0.0.1:9000" (MinIO).
 * Yol biçimi (path-style) adresleme kullanılır: <endpoint>/<bucket>/<önek><anahtar>.
 * fetch enjekte edilebilir (testler sahte fetch verir; gerçek hizmete bağlanılmaz).
 */
export function createS3Store({ endpoint, region = 'us-east-1', bucket, prefix = '', accessKeyId, secretAccessKey, sessionToken = null, fetch: f = globalThis.fetch, now = () => new Date() } = {}) {
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) throw new Error('createS3Store: endpoint, bucket, accessKeyId, secretAccessKey gerekli');
  const base = new URL(endpoint);
  if (base.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname)) throw new Error('S3 uç noktası https olmalı (yerel geliştirme hariç)');
  async function req(method, key, body = null) {
    if (typeof key !== 'string' || !KEY_RE.test(key)) throw new Error('geçersiz nesne anahtarı');
    const objPath = '/' + [bucket, ...(prefix + key).split('/')].map(uriEncode).join('/');
    const url = new URL(objPath, base);
    const payloadHash = body ? sha256hex(body) : EMPTY_SHA256;
    const date = amzDate(now());
    const headers = { host: url.host, 'x-amz-content-sha256': payloadHash, 'x-amz-date': date };
    if (sessionToken) headers['x-amz-security-token'] = sessionToken;
    if (body) headers['content-type'] = 'application/octet-stream';
    const { authorization } = signV4({ method, path: objPath, headers, payloadHash, region, service: 's3', accessKeyId, secretAccessKey, date });
    const send = { ...headers, authorization };
    delete send.host;
    return f(url.href, { method, headers: send, body: body ?? undefined });
  }
  return {
    kind: 's3',
    async put(key, bytes) { const r = await req('PUT', key, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)); if (!r.ok) throw new Error(`S3 PUT ${r.status}`); },
    async get(key) {
      const r = await req('GET', key);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`S3 GET ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    },
    async del(key) { const r = await req('DELETE', key); if (!r.ok && r.status !== 404) throw new Error(`S3 DELETE ${r.status}`); },
    async has(key) { const r = await req('HEAD', key); return r.ok; },
  };
}
