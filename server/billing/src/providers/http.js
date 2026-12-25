// Sağlayıcı istemcileri için küçük JSON HTTP sarmalayıcı. `fetch` dışarıdan verilir (testlerde sahte; ağ yok).
import { BillingError } from '../util.js';

export async function requestJson(fetchImpl, { method, url, headers = {}, body, timeoutMs = 15_000 }) {
  if (typeof fetchImpl !== 'function') throw new BillingError('E_CONFIG', 'fetch yok', { status: 500 });
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let res, text;
  try {
    res = await fetchImpl(url, {
      method,
      headers: { accept: 'application/json', ...(body != null ? { 'content-type': 'application/json' } : {}), ...headers },
      body: body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
      signal: ac.signal,
      redirect: 'error',
    });
    text = await res.text(); // süre sınırı gövdeyi de kapsar: yarıda duran yanıt abonelik kilidini tutmasın
  } catch (e) {
    throw new BillingError('E_PROVIDER_UNREACHABLE', 'sağlayıcıya ulaşılamadı', { status: 502, cause: e });
  } finally {
    clearTimeout(timer);
  }
  let json = null;
  if (text) {
    try { json = JSON.parse(text); } catch { throw new BillingError('E_PROVIDER', `sağlayıcı yanıtı JSON değil (HTTP ${res.status})`, { status: 502 }); }
  }
  return { status: res.status, ok: res.ok, json };
}
