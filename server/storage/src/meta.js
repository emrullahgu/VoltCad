// Üst veri deposu: kullanıcı anahtar demetleri, klasörler, projeler, sürümler, paylaşımlar.
// Tek süreçli sunucu için bellek içi durum + (isteğe bağlı) JSON dosyasına atomik kalıcılık. Bütün değişiklikler
// tx() içinde SIRAYLA yapılır (eşzamanlı iki kayıt aynı sürüm numarasını alamaz). Çok örnekli kurulumda bu arayüz
// (tx / read) bir veritabanı (PostgreSQL vb.) bağdaştırıcısıyla değiştirilir.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { dict } from './util.js';

export const META_VERSION = 1;
const TABLES = ['users', 'folders', 'projects', 'shares'];

function empty() { const s = { v: META_VERSION }; for (const t of TABLES) s[t] = dict(); return s; }
function revive(o) {
  const s = empty();
  if (!o || o.v !== META_VERSION) return s;
  for (const t of TABLES) for (const [k, v] of Object.entries(o[t] || {})) if (k !== '__proto__') s[t][k] = v;
  for (const f of Object.values(s.folders)) f.members = Object.assign(dict(), f.members || {});
  return s;
}

export async function createMetaStore({ file = null } = {}) {
  let state = empty();
  if (file) {
    try { state = revive(JSON.parse(await fs.readFile(file, 'utf8'))); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
  let chain = Promise.resolve();
  async function persist() {
    if (!file) return;
    await fs.mkdir(path.dirname(path.resolve(file)), { recursive: true });
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    const fh = await fs.open(tmp, 'w');
    try { await fh.writeFile(JSON.stringify(state)); await fh.sync(); } finally { await fh.close(); }
    await fs.rename(tmp, file);
  }
  return {
    /** Salt okuma (anlık durum; değiştirmeyin) */
    read: () => state,
    /** Sıralı değişiklik: fn(state) döndürdüğü değer tx sonucu olur; fn fırlatırsa durum değişmemiş sayılmaz —
     *  bu yüzden fn önce DOĞRULAR, sonra değiştirir (servis katmanı kuralı). */
    tx(fn) {
      const run = async () => { const out = await fn(state); await persist(); return out; };
      const p = chain.then(run, run);
      chain = p.catch(() => {});
      return p;
    },
  };
}
