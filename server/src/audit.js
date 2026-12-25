// Denetim kaydı: yalnız eklenir, karma zinciriyle bağlıdır (her kayıt öncekinin özetini taşır; araya ekleme / silme
// verify() ile görülür). Parola, belirteç, kod gibi gizli değerler HİÇ yazılmaz (sanitize). IP adresi kısaltılmış tutulur.
// KVKK: hesap silinince kullanıcı kimliği takma adla değiştirilir (pseudonymize), olay kaydı güvenlik amacıyla kalır.
import { sha256Hex, truncateIp } from './util.js';

const SECRET_KEYS = /pass|secret|token|code|otp|totp|verifier|cookie|authorization|recovery/i;

function sanitize(v, depth = 0) {
  if (v == null || typeof v !== 'object') return typeof v === 'string' ? v.slice(0, 300) : v;
  if (depth > 3) return '[…]';
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => sanitize(x, depth + 1));
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = SECRET_KEYS.test(k) ? '[gizli]' : sanitize(x, depth + 1);
  return out;
}

export const actorRef = (a) => (a ? sha256Hex('vc-actor:' + a).slice(0, 32) : null);
const digest = (prev, r) => sha256Hex(prev + JSON.stringify([r.seq, r.at, r.type, r.actorRef, r.ip, r.details]));

export function createAuditLog({ now = () => Date.now(), sink = null, entries = [] } = {}) {
  const list = structuredClone(entries);
  function append(type, { actor = null, ip = '', details = {} } = {}) {
    const prev = list.length ? list[list.length - 1].hash : '0'.repeat(64);
    const rec = { seq: list.length + 1, at: now(), type: String(type), actor: actor || null, actorRef: actorRef(actor), ip: truncateIp(ip), details: sanitize(details), prev };
    rec.hash = digest(prev, rec);
    list.push(rec);
    try { sink?.(rec); } catch { /* kayıt hedefi hatası akışı bozmaz */ }
    return rec;
  }
  /** Zincir bütünlüğü: {ok, brokenAt} */
  function verify() {
    let prev = '0'.repeat(64);
    for (const r of list) {
      const h = digest(prev, r);
      if (r.prev !== prev || r.hash !== h) return { ok: false, brokenAt: r.seq };
      prev = r.hash;
    }
    return { ok: true, brokenAt: null };
  }
  /**
   * Hesap silinince: kullanıcının kayıtlarında actor takma adla değiştirilir. Zincir actor'un kendisini değil, ekleme anındaki
   * actorRef özetini kapsar: takma adlandırma zinciri BOZMAZ ve yeniden hesaplama gerekmez (geçmiş kurcalanamaz kalır).
   * Kullanıcı kaydı silindiği için actorRef (rastgele kimliğin özeti) artık bir kişiye bağlanamaz.
   */
  function pseudonymize(actor, alias) {
    let changed = 0;
    for (const r of list) if (r.actor === actor) { r.actor = alias; changed++; }
    append('audit.pseudonymized', { actor: alias, details: { count: changed } });
    return changed;
  }
  return { append, verify, pseudonymize, list: () => structuredClone(list), forActor: (a) => structuredClone(list.filter((r) => r.actor === a)) };
}
