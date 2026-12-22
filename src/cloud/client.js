// Bulut depo (Ü6.9) — HTTP API istemcisi (DOM yok). Ağ çağrısı DOĞRUDAN yapılmaz: send(req) enjekte edilir.
// Uygulamada send = egressSend (src/ext-api.js çıkış kapısı: rıza + her gönderimde önizleme + denetim kaydı);
// testlerde sunucunun app.handle işleyicisine bağlanan sahte bir taşıyıcı verilir.
//   createCloudClient({baseUrl, send, token: async () => belirteç, target: 'voltcad-cloud'})
// Sunucu API'si: server/storage/src/http.js
import { encodeFrame, decodeFrame } from './format.js';

export class CloudError extends Error {
  constructor(status, code, message, extra = {}) { super(message || code); this.status = status; this.code = code; Object.assign(this, { extra }); }
}

const maxQ = (n) => (Number.isFinite(n) && n > 0 ? `&max=${Math.floor(n)}` : '');
function frame(buf) { try { return decodeFrame(new Uint8Array(buf)); } catch (e) { throw new CloudError(502, 'INTEGRITY', e.message); } }

export function createCloudClient({ baseUrl, send, token, target = 'voltcad-cloud' } = {}) {
  if (typeof send !== 'function') throw new Error('createCloudClient: send gerekli');
  const root = String(baseUrl || '').replace(/\/+$/, '');
  async function call(method, path, { body = null, json = undefined, auth = true, headers = {}, summary = '', raw = false } = {}) {
    const h = { ...headers };
    if (auth) {
      const tok = typeof token === 'function' ? await token() : token;
      if (!tok) throw new CloudError(401, 'NO_TOKEN', 'hesap girişi gerekli');
      h.authorization = `Bearer ${tok}`;
    }
    let payload = body;
    if (json !== undefined) { payload = JSON.stringify(json); h['content-type'] = 'application/json'; } else if (body) h['content-type'] = 'application/octet-stream';
    const res = await send({ target, url: root + path, method, headers: h, body: payload, summary, redirect: 'error' });
    if (!res.ok) {
      let j = null;
      try { j = await res.json(); } catch { /* gövde yok */ }
      const { error, message, ...extra } = j || {};
      throw new CloudError(res.status, error || `HTTP_${res.status}`, message || `HTTP ${res.status}`, extra);
    }
    if (raw) return res;
    return res.json();
  }
  return {
    baseUrl: root,
    bootstrap: () => call('GET', '/v1/bootstrap', { summary: 'bootstrap' }),
    putKeys: (bundle, { replace = false } = {}) => call('PUT', `/v1/keys${replace ? '?replace=1' : ''}`, { json: bundle, summary: 'keys' }),
    createFolder: (f) => call('POST', '/v1/folders', { json: f, summary: 'folder' }),
    patchFolder: (fid, f) => call('PATCH', `/v1/folders/${fid}`, { json: f }),
    deleteFolder: (fid, { withProjects = false } = {}) => call('DELETE', `/v1/folders/${fid}${withProjects ? '?projects=1' : ''}`),
    setMember: (fid, uid, m) => call('PUT', `/v1/folders/${fid}/members/${encodeURIComponent(uid)}`, { json: m }),
    removeMember: (fid, uid) => call('DELETE', `/v1/folders/${fid}/members/${encodeURIComponent(uid)}`),
    putVersion: (pid, head, blob, summary = '') => call('PUT', `/v1/projects/${pid}`, { body: encodeFrame(head, blob), summary }),
    patchProject: (pid, p) => call('PATCH', `/v1/projects/${pid}`, { json: p }),
    deleteProject: (pid) => call('DELETE', `/v1/projects/${pid}`),
    versions: (pid) => call('GET', `/v1/projects/${pid}/versions`),
    /** Şifreli zarf → {bytes, rev, sha256, encMeta}. Sürüm ve özet gövde çerçevesinden okunur: masaüstü çıkış kapısı özel
     *  yanıt başlıklarını iletmez. maxBytes: bu istemcinin alabileceği en büyük dosya (aşılırsa sunucu 413 döner). */
    async blob(pid, rev = 'head', { maxBytes = null } = {}) {
      const res = await call('GET', `/v1/projects/${pid}/blob?rev=${encodeURIComponent(rev)}${maxQ(maxBytes)}`, { raw: true });
      const { head, blob } = frame(await res.arrayBuffer());
      if (!Number.isInteger(head.rev) || head.rev < 1 || typeof head.sha256 !== 'string') throw new CloudError(502, 'INTEGRITY', 'yanıtta sürüm ya da özet yok');
      return { bytes: blob, rev: head.rev, sha256: head.sha256, encMeta: head.encMeta ?? null };
    },
    createShare: (pid, s) => call('POST', `/v1/projects/${pid}/shares`, { json: s, summary: 'share' }),
    shares: (pid) => call('GET', `/v1/projects/${pid}/shares`),
    deleteShare: (sid) => call('DELETE', `/v1/shares/${sid}`),
    async openShare(sid, authB64, { maxBytes = null } = {}) {
      const res = await call('POST', `/v1/s/${sid}/open${maxQ(maxBytes).replace('&', '?')}`, { auth: false, headers: { 'x-share-auth': authB64 }, raw: true });
      return frame(await res.arrayBuffer());
    },
    /** Depodaki bütün verimi sil (KVKK). confirm: kendi kullanıcı kimliği */
    deleteAccount: (userId) => call('DELETE', '/v1/account', { json: { confirm: userId } }),
  };
}
