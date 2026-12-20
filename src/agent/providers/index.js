// Ajan sağlayıcıları — giriş noktası: yapılandırma, çıkış hedefi, fabrika, sağlayıcı yöneticisi (saf mantık, DOM yok).
// Ayrıntı: docs/features/agent-providers.md · Arayüz: src/ext/agent-providers.js · Masaüstü: electron/ipc/agent.cjs
//
// Desteklenen türler (K-A1/K-A2):
//   anthropic  Anthropic Claude Messages API              (bulut; rıza gerekir)
//   openai     OpenAI uyumlu Chat Completions uç noktası  (OpenAI, Azure OpenAI, yerel sunucular; taban adres yapılandırılır)
//   ollama     Yerel Ollama /api/chat                       (loopback'te rızasız)
//   mock       Sahte sağlayıcı (testler)
// Model kimlikleri koda gömülmez: listModels() sağlayıcının model uç noktasından okur, kullanıcı seçer.
// Bulut kullanımı varsayılan KAPALI: her sağlayıcı yapılandırması ayrı bir çıkış hedefi ('agent:<kimlik>', scope:'project')
// olarak kaydedilir; rıza sağlayıcı + proje başına verilir. Bütün kökenleri loopback olan hedef rızasızdır.
// Anahtarlar yapılandırmayla birlikte SAKLANMAZ (save() anahtar alanı içermez); anahtar deposu ayrıdır (transport.js).
import { t } from '../../i18n.js';
import { parseUrl, isLoopbackHost, isPrivateHost } from '../../privacy/egress.js';
import { createAnthropicProvider, DEFAULT_BASE_URL as ANTHROPIC_URL } from './anthropic.js';
import { createOpenAICompatProvider, DEFAULT_BASE_URL as OPENAI_URL } from './openai-compat.js';
import { createOllamaProvider, DEFAULT_BASE_URL as OLLAMA_URL } from './ollama.js';
import { createMockProvider } from './mock.js';

export { createAnthropicProvider, createOpenAICompatProvider, createOllamaProvider, createMockProvider };
export { ProviderError, ERROR_CODES } from './common.js';
export { createMemoryKeyStore, createDesktopKeyStore, createGateTransport, createDesktopTransport, createDesktopWire, applyAuth, CALL_HEADER } from './transport.js';

export const PROVIDER_KINDS = Object.freeze(['anthropic', 'openai', 'ollama', 'mock']);
export const DEFAULT_BASE_URLS = Object.freeze({ anthropic: ANTHROPIC_URL, openai: OPENAI_URL, ollama: OLLAMA_URL });
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;
const KIND_LABEL = { anthropic: 'Anthropic Claude', openai: 'OpenAI', ollama: 'Ollama', mock: 'Mock' };

/**
 * Yapılandırmayı normalleştir; geçersizse Error fırlatır. Anahtar alanları (key, apiKey) kabul edilmez ve düşer.
 * Alanlar: {id, kind, label, baseUrl, model, auth ('openai': bearer | api-key | none; 'ollama': none | bearer),
 *           apiVersion, maxTokensParam, streamUsage, strict, systemRole, toolChoice, effort, numCtx, keepAlive}
 */
export function normalizeConfig(c = {}) {
  const kind = String(c.kind || '');
  if (!PROVIDER_KINDS.includes(kind)) throw new Error(t('Bilinmeyen sağlayıcı türü: {kind}', { kind: kind.slice(0, 30) }));
  const id = String(c.id || kind).toLowerCase();
  if (!ID_RE.test(id)) throw new Error(t('Geçersiz sağlayıcı kimliği: {id}', { id: id.slice(0, 50) }));
  const baseUrl = String(c.baseUrl || DEFAULT_BASE_URLS[kind] || 'http://127.0.0.1').trim().replace(/\/+$/, '');
  const u = kind === 'mock' ? { host: '127.0.0.1', scheme: 'http:' } : parseUrl(baseUrl);
  if (!u || (u.scheme !== 'https:' && u.scheme !== 'http:')) throw new Error(t('Geçersiz sağlayıcı adresi: {url}', { url: baseUrl.slice(0, 120) }));
  // düz http yalnız bu bilgisayar ya da yerel ağ (RFC 1918) için: anahtar ve çizim verisi şifresiz internete gitmez
  if (u.scheme === 'http:' && !isPrivateHost(u.host)) throw new Error(t('Düz http yalnız bu bilgisayar ya da yerel ağ adresleri için kullanılabilir: {url}', { url: baseUrl.slice(0, 120) }));
  const out = { id, kind, label: String(c.label || KIND_LABEL[kind]).slice(0, 80), baseUrl, model: String(c.model || '').slice(0, 200) };
  if (kind === 'openai') {
    out.auth = ['bearer', 'api-key', 'none'].includes(c.auth) ? c.auth : (isLoopbackHost(u.host) ? 'none' : 'bearer');
    if (c.apiVersion) out.apiVersion = String(c.apiVersion).slice(0, 40);
    if (c.maxTokensParam === 'max_tokens' || c.maxTokensParam === 'max_completion_tokens') out.maxTokensParam = c.maxTokensParam;
    if (c.streamUsage === false) out.streamUsage = false;
    if (c.systemRole === 'developer') out.systemRole = 'developer';
  } else if (kind === 'ollama') {
    out.auth = c.auth === 'bearer' ? 'bearer' : 'none';
    if (c.numCtx) out.numCtx = Math.max(256, Math.floor(Number(c.numCtx)) || 0) || undefined;
    if (c.keepAlive) out.keepAlive = String(c.keepAlive).slice(0, 20);
  } else if (kind === 'anthropic') {
    out.auth = 'x-api-key';
    if (c.apiVersion) out.apiVersion = String(c.apiVersion).slice(0, 40);
    if (['low', 'medium', 'high', 'xhigh', 'max'].includes(c.effort)) out.effort = c.effort;
  }
  if (c.strict) out.strict = true;
  if (c.toolChoice === 'none') out.toolChoice = 'none';
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

/** Sağlayıcının bulutta (makine dışında) olup olmadığı */
export function isCloudConfig(cfg) {
  if (cfg.kind === 'mock') return false;
  const u = parseUrl(cfg.baseUrl);
  return !u || !isLoopbackHost(u.host);
}

/** Yapılandırmanın çıkış hedefi tanımı (registerEgressTarget / egressSend target alanı) */
export function providerTarget(cfg) {
  const u = parseUrl(cfg.baseUrl);
  const origin = u ? u.origin : 'http://127.0.0.1';
  const loop = !!u && isLoopbackHost(u.host);
  const lan = !!u && !loop && u.scheme === 'http:' && isPrivateHost(u.host);
  return {
    id: `agent:${cfg.id}`,
    label: t('Yapay zekâ ajanı: {provider}', { provider: cfg.label }),
    origins: [origin],
    purpose: loop
      ? t('Yerel yapay zekâ sunucusu (bu bilgisayar). İstem, sohbet geçmişi ve araç sonuçları (çizimden seçilmiş bilgiler) gönderilir; veri makineden çıkmaz.')
      : t('İstem, sohbet geçmişi ve araç sonuçları (çizimden seçilmiş bilgiler) seçtiğiniz yapay zekâ sağlayıcısına gönderilir. API anahtarınız istekle birlikte bu sağlayıcıya gider.'),
    kind: 'llm',
    scope: 'project',
    ...(lan ? { lan: true } : {}),
    consent: loop ? 'none' : 'required',
  };
}

/** Anahtarın bağlanacağı köken ve şema (ana süreç anahtarı yalnız bu kökene gönderir) */
export function keyBinding(cfg) {
  const u = parseUrl(cfg.baseUrl);
  return { origin: u ? u.origin : '', auth: cfg.auth || 'none' };
}

/**
 * Rıza kapsamı (proje anahtarı) üreticisi. getApp() → {filePath, fileName} (uygulama nesnesi), onLoad(cb) → çizim her
 * yüklendiğinde / yeni çizim açıldığında cb (ör. doc.on(k => k === 'load' && cb())). Kayıtlı çizimde kapsam TAM DOSYA
 * YOLUDUR (aynı adlı iki klasördeki projeler ayrı); kaydedilmemiş çizimde oturuma özgü rastgele kimlik + yükleme sayacı
 * (her yeni çizim ayrı kapsam: bir yeni çizime verilen rıza sonrakini kapsamaz). session: sınamalar için sabitlenebilir.
 */
export function createProjectScope({ getApp, onLoad = null, session = null } = {}) {
  const sid = session || (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID().slice(0, 13) : Math.random().toString(36).slice(2, 15));
  let gen = 0;
  let hooked = false;
  return function scope() {
    if (!hooked && onLoad) { try { hooked = onLoad(() => { gen++; }) !== false; } catch { /* sonra yeniden denenir */ } }
    let app = null;
    try { app = getApp?.() || null; } catch { app = null; }
    if (!app) return '';
    if (app.filePath) return String(app.filePath);
    return `${String(app.fileName || '')}#${sid}.${gen}`;
  };
}

/** Sağlayıcı nesnesi üret. deps: {send} (taşıma; mock için gerekmez), mock için {replies, models} */
export function createProvider(cfg, deps = {}) {
  const c = normalizeConfig(cfg);
  switch (c.kind) {
    case 'anthropic': return createAnthropicProvider(c, deps);
    case 'openai': return createOpenAICompatProvider(c, deps);
    case 'ollama': return createOllamaProvider(c, deps);
    default: return createMockProvider({ ...deps, label: c.label });
  }
}

/**
 * Sağlayıcı yöneticisi (uygulama geneli; src/ext/agent-providers.js kurar).
 *   register(spec) → çıkış işlevi          (src/ext-api.js registerEgressTarget)
 *   bind(cfg, {target, getScope, label})  taşıma bağlayıcısı (createGateTransport / createDesktopTransport)
 *   storage {get(), set(v)}                yapılandırma kalıcılığı (anahtarsız); yoksa bellekte
 *   keys                                   anahtar deposu (transport.js arayüzü)
 *   browser                                web: Anthropic doğrudan tarayıcı erişim başlığını ekle
 *   getScope() → dize                      varsayılan proje kapsamı (ör. açık çizimin adı); setScope ile ezilir
 * Kapsam (rıza proje başına): setScope(projeAnahtarı). Boş kapsam "kapsamsız" rızadır.
 */
export function createProviderManager({ register = null, bind, storage = null, keys = null, browser = false, getScope = null } = {}) {
  if (typeof bind !== 'function') throw new Error(t('Sağlayıcı taşıma katmanı yok'));
  const configs = new Map();
  const offs = new Map();
  const instances = new Map();
  const listeners = new Set();
  let scope = '';
  let active = '';
  const currentScope = () => { if (scope) return scope; try { return String(getScope?.() ?? '').slice(0, 200); } catch { return ''; } };
  const fire = () => { for (const fn of listeners) { try { fn(); } catch { /* yok */ } } };
  const save = () => { try { storage?.set?.({ active, providers: [...configs.values()] }); } catch { /* depolama kapalı */ } };
  const make = (c) => {
    const target = providerTarget(c);
    const send = bind(c, { target, getScope: () => currentScope(), label: c.label });
    return createProvider(c.kind === 'anthropic' && browser ? { ...c, browser: true } : c, { send });
  };
  function upsert(cfg, { persist = true } = {}) {
    const c = normalizeConfig(cfg);
    // adres ya da şema değişirse eski anahtar yeni adrese taşınmaz: silinir, yeniden girilmesi gerekir
    const prev = configs.get(c.id);
    if (prev) {
      const a = keyBinding(prev), b = keyBinding(c);
      if (a.origin !== b.origin || a.auth !== b.auth) { try { keys?.clear?.(c.id); } catch { /* yok */ } }
    }
    try { offs.get(c.id)?.(); } catch { /* yok */ }
    offs.delete(c.id);
    if (register && c.kind !== 'mock') offs.set(c.id, register(providerTarget(c)));
    configs.set(c.id, c);
    instances.delete(c.id);
    if (!active) active = c.id;
    if (persist) save();
    fire();
    return c;
  }
  // kayıtlı yapılandırmaları yükle (geçersizler atlanır)
  try {
    const s = storage?.get?.();
    for (const c of Array.isArray(s?.providers) ? s.providers : []) { try { upsert(c, { persist: false }); } catch { /* atla */ } }
    if (s?.active && configs.has(s.active)) active = s.active;
  } catch { /* yok */ }

  return {
    list: () => [...configs.values()].map((c) => ({ ...c, cloud: isCloudConfig(c) })),
    get: (id) => (configs.has(id) ? { ...configs.get(id) } : null),
    upsert,
    remove(id) {
      if (!configs.has(id)) return false;
      try { offs.get(id)?.(); } catch { /* yok */ }
      offs.delete(id); configs.delete(id); instances.delete(id);
      try { keys?.clear?.(id); } catch { /* yok */ }
      if (active === id) active = configs.keys().next().value || '';
      save(); fire();
      return true;
    },
    /** Sağlayıcı nesnesi (agent-core runAgent provider seçeneği) */
    provider(id = active) {
      const c = configs.get(id);
      if (!c) return null;
      if (!instances.has(id)) instances.set(id, make(c));
      return instances.get(id);
    },
    /** Anahtarı gir: yapılandırmanın kökenine ve şemasına bağlanır (masaüstünde ana süreç yalnız oraya gönderir) */
    async setKey(id, key) {
      const c = configs.get(id);
      if (!c) throw new Error(t('Sağlayıcı yok: {id}', { id }));
      return keys?.set?.(id, key, keyBinding(c));
    },
    setModel(id, model) { const c = configs.get(id); if (!c) return; upsert({ ...c, model }); },
    async listModels(id = active, opts = {}) { const p = this.provider(id); if (!p) throw new Error(t('Sağlayıcı yok: {id}', { id })); return p.listModels(opts); },
    get active() { return active; },
    setActive(id) { if (configs.has(id)) { active = id; save(); fire(); } },
    get scope() { return currentScope(); },
    setScope(s) { scope = String(s ?? '').slice(0, 200); },
    target: (id) => (configs.has(id) ? providerTarget(configs.get(id)) : null),
    keys,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
}
