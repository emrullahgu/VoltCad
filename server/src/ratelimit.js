// Hız sınırı (jeton kovası) ve hesap kilidi. Bellek içi; birden çok sunucu örneğinde ortak depo (Redis vb.) gerekir —
// arayüz aynı kalır (hit / reset). OWASP API4:2023 "Unrestricted Resource Consumption", API2 "Broken Authentication".
import { MINUTE } from './util.js';

/**
 * Kurallar: { ad: {capacity, perMs} } — capacity jeton, her perMs'de capacity kadar dolar (doğrusal).
 * hit(rule, key) → {ok, retryAfter (sn)}.
 */
export function createRateLimiter(rules, { now = () => Date.now(), maxKeys = 100000 } = {}) {
  const buckets = new Map();
  function hit(rule, key, cost = 1) {
    const r = rules[rule];
    if (!r) return { ok: true, retryAfter: 0 };
    const k = rule + '|' + key;
    const t = now();
    let b = buckets.get(k);
    if (!b) {
      if (buckets.size >= maxKeys) prune(t);
      b = { tokens: r.capacity, at: t };
      buckets.set(k, b);
    }
    b.tokens = Math.min(r.capacity, b.tokens + ((t - b.at) / r.perMs) * r.capacity);
    b.at = t;
    if (b.tokens >= cost) { b.tokens -= cost; return { ok: true, retryAfter: 0 }; }
    const need = cost - b.tokens;
    return { ok: false, retryAfter: Math.max(1, Math.ceil((need / r.capacity) * r.perMs / 1000)) };
  }
  function prune(t) {
    for (const [k, b] of buckets) {
      const r = rules[k.slice(0, k.indexOf('|'))];
      if (!r || t - b.at > r.perMs) buckets.delete(k);
    }
  }
  return { hit, reset: (rule, key) => buckets.delete(rule + '|' + key), size: () => buckets.size };
}

export const DEFAULT_RULES = Object.freeze({
  global: { capacity: 300, perMs: MINUTE },         // IP başına genel
  login_ip: { capacity: 20, perMs: MINUTE },        // IP başına giriş denemesi
  login_account: { capacity: 5, perMs: MINUTE },    // hesap başına giriş denemesi
  register_ip: { capacity: 5, perMs: 60 * MINUTE }, // IP başına kayıt
  email_send: { capacity: 3, perMs: 60 * MINUTE },  // adres başına e-posta (doğrulama / parola sıfırlama)
  token: { capacity: 30, perMs: MINUTE },           // istemci + IP başına belirteç uç noktası
  mfa: { capacity: 5, perMs: MINUTE },              // hesap başına MFA kodu denemesi
  entitlement: { capacity: 30, perMs: MINUTE },     // hesap başına yetki belirteci
});

/**
 * Hesap kilidi: windowMs içinde maxFailures başarısız giriş → lockMs boyunca kilit. Başarılı girişte sayaç sıfırlanır.
 */
export function createLockout({ maxFailures = 10, windowMs = 15 * MINUTE, lockMs = 15 * MINUTE, maxKeys = 100000, now = () => Date.now() } = {}) {
  const st = new Map();
  return {
    locked(key) { const s = st.get(key); return !!s && s.until > now(); },
    fail(key) {
      const t = now();
      if (st.size >= maxKeys) for (const [k, v] of st) if (v.until <= t && !v.fails.some((x) => t - x < windowMs)) st.delete(k);
      const s = st.get(key) || { fails: [], until: 0 };
      s.fails = s.fails.filter((x) => t - x < windowMs);
      s.fails.push(t);
      if (s.fails.length >= maxFailures) { s.until = t + lockMs; s.fails = []; }
      st.set(key, s);
      return s.until > t;
    },
    success(key) { st.delete(key); },
  };
}
