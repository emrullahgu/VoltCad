// Veri deposu: bellek içi, isteğe bağlı JSON dosyasına atomik anlık görüntü (geliştirme / tek örnek). Üretimde bir veritabanı
// (PostgreSQL vb.) aynı yöntem adlarıyla bağlanır. Gizli değerler (parola, belirteç, kod) yalnız özet olarak saklanır.
import fs from 'node:fs';
import path from 'node:path';

const TABLES = ['users', 'sessions', 'authRequests', 'codes', 'accessTokens', 'refreshTokens', 'emailTokens', 'devices', 'teams', 'invites', 'revoked', 'issued', 'trialMarks', 'outbox'];

export function createStore({ file = null, now = () => Date.now() } = {}) {
  const db = Object.fromEntries(TABLES.map((t) => [t, new Map()]));
  let auditEntries = [];

  if (file && fs.existsSync(file)) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const t of TABLES) for (const [k, v] of Object.entries(j[t] || {})) db[t].set(k, v);
      auditEntries = Array.isArray(j.audit) ? j.audit : [];
    } catch (err) { throw new Error(`Veri dosyası okunamadı: ${err.message}`); }
  }

  let saveTimer = null;
  function persist(audit) {
    if (!file) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => flush(audit), 50);
    saveTimer.unref?.();
  }
  function flush(audit) {
    if (!file) return;
    const out = Object.fromEntries(TABLES.map((t) => [t, Object.fromEntries(db[t])]));
    out.audit = audit ? audit.list() : auditEntries;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(out), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  /** Süresi geçen geçici kayıtları temizle */
  function sweep() {
    const t = now();
    for (const name of ['sessions', 'authRequests', 'codes', 'accessTokens', 'refreshTokens', 'emailTokens', 'invites']) {
      for (const [k, v] of db[name]) if (v && Number(v.exp) && v.exp < t) db[name].delete(k);
    }
    for (const [k, v] of db.revoked) if (v && Number(v.until) < t) db.revoked.delete(k);
    for (const [k, v] of db.trialMarks) if (v && Number(v.until) < t) db.trialMarks.delete(k);
    for (const [k, v] of db.issued) if (v && Number(v.until) < t) db.issued.delete(k);
  }

  const api = {
    t: db,
    get: (table, id) => db[table].get(id) || null,
    put: (table, id, v) => { db[table].set(id, v); return v; },
    del: (table, id) => db[table].delete(id),
    all: (table) => [...db[table].values()],
    find: (table, fn) => { for (const v of db[table].values()) if (fn(v)) return v; return null; },
    filter: (table, fn) => [...db[table].values()].filter(fn),
    userByEmail: (email) => api.find('users', (u) => u.email === email),
    auditEntries: () => auditEntries,
    sweep, persist, flush,
  };
  return api;
}
