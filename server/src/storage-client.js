// Bulut depo hizmetinin (server/storage) servis uçları: hesap silme ve ekipten çıkarma. Sözleşme: server/storage/README.md
// "Hesap servisinin çağıracağı uçlar". Kimlik: paylaşılan gizli STORAGE_SERVICE_TOKEN (yalnız iki sunucu bilir; kullanıcı
// belirteci bu uçlarda geçmez). Yalnız kimlik gönderilir. Hata fırlatır → çağıran (server/src/outbox.js) yeniden dener.

/** config: {url: https kökeni (geliştirmede loopback http), serviceToken} */
export function createStorageClient({ url, serviceToken, fetch: fetchImpl = globalThis.fetch, timeoutMs = 15000 }) {
  if (!url || !serviceToken || String(serviceToken).length < 32) throw new Error('depo hizmeti: adres ve en az 32 karakterlik servis belirteci gerekli');
  const root = new URL(url).origin;
  async function del(path) {
    let res;
    try {
      // redirect 'error': servis belirteci başka bir adrese taşınmasın
      res = await fetchImpl(root + path, { method: 'DELETE', headers: { authorization: `Bearer ${serviceToken}` }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) { throw new Error(`depo hizmetine ulaşılamadı (${err?.cause?.code || err?.name || 'ağ'})`); }
    const j = await res.json().catch(() => null);
    if (!res.ok || j?.ok !== true) throw new Error(`depo hizmeti ${res.status} ${typeof j?.error === 'string' ? j.error.slice(0, 40) : ''}`.trim());
    return j;
  }
  const id = encodeURIComponent;
  return {
    eraseUser: (userId) => del(`/v1/service/users/${id(userId)}`),
    removeTeamMember: (teamId, userId) => del(`/v1/service/teams/${id(teamId)}/members/${id(userId)}`),
  };
}
