// Bellek içi belirteç kovası hız sınırlayıcı (çok örnekli kurulumda paylaşılan depo gerekir).
//   take(key, cost) → 0 (izin) | beklenecek saniye     take.refund(key, cost) → harcanan hakkı geri ver
export function createRateLimiter({ capacity = 120, refillPerSec = 2, now = () => Date.now(), maxKeys = 50000 } = {}) {
  const buckets = new Map();
  function take(key, cost = 1) {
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
  }
  take.refund = (key, cost = 1) => { const b = buckets.get(key); if (b) b.tokens = Math.min(capacity, b.tokens + cost); };
  return take;
}
