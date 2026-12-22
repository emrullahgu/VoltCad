// Üst veri deposu: kullanıcı anahtar demetleri, klasörler, projeler, sürümler, paylaşımlar.
// Tek süreçli sunucu için bellek içi durum + (isteğe bağlı) JSON dosyasına atomik kalıcılık. Bütün değişiklikler
// tx() içinde SIRAYLA yapılır (eşzamanlı iki kayıt aynı sürüm numarasını alamaz). Çok örnekli kurulumda bu arayüz
// (tx / read) bir veritabanı (PostgreSQL vb.) bağdaştırıcısıyla değiştirilir.
//
// tx() GERÇEK işlemdir: fn durumun bir KOPYASI üzerinde çalışır, kopya diske yazılır, ancak ondan sonra canlı durum olur.
// fn fırlatırsa ya da disk yazımı başarısız olursa canlı durum değişmez.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { dict } from './util.js';

export const META_VERSION = 1;
const TABLES = ['users', 'folders', 'projects', 'shares'];
// trash: silinmeyi bekleyen nesne anahtarları · cutoffs: bu andan önce verilmiş belirteçleri reddedilen kullanıcılar (özet → sn)
const EXTRA = ['trash', 'cutoffs'];

function empty() { const s = { v: META_VERSION }; for (const t of [...TABLES, ...EXTRA]) s[t] = dict(); return s; }
const isObj = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
/** Ayrıştırılmış dosyayı duruma çevir. Tanınmayan sürüm / biçimde FIRLATIR: boş durumla başlayıp dosyayı ezmek veri kaybıdır. */
function revive(o) {
  if (!isObj(o) || o.v !== META_VERSION) throw new Error(`üst veri sürümü tanınmıyor (v=${isObj(o) ? o.v : '?'}, beklenen ${META_VERSION})`);
  for (const t of TABLES) if (!isObj(o[t])) throw new Error(`üst veri biçimi tanınmıyor (${t} tablosu yok)`);
  const s = empty();
  for (const t of [...TABLES, ...EXTRA]) for (const [k, v] of Object.entries(o[t] || {})) if (k !== '__proto__') s[t][k] = v;
  for (const f of Object.values(s.folders)) f.members = Object.assign(dict(), f.members || {});
  return s;
}

/** fsImpl: testler için (yazma hatası benzetimi) */
export async function createMetaStore({ file = null, fsImpl = fs } = {}) {
  let state = empty();
  let json = JSON.stringify(state);
  let backupPending = false;
  if (file) {
    let text = null;
    try { text = await fsImpl.readFile(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (text != null) {
      try { state = revive(JSON.parse(text)); } catch (e) { throw new Error(`Üst veri dosyası okunamadı, sunucu başlatılmadı (dosyaya dokunulmadı): ${file}: ${e.message}`); }
      json = JSON.stringify(state);
      backupPending = true;
    }
  }
  let chain = Promise.resolve();
  async function persist(text) {
    if (!file) return;
    await fsImpl.mkdir(path.dirname(path.resolve(file)), { recursive: true });
    if (backupPending) { try { await fsImpl.copyFile(file, `${file}.bak`); } catch (e) { if (e.code !== 'ENOENT') throw e; } backupPending = false; } // başlangıçtan sonraki ilk yazmadan önce
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    try {
      const fh = await fsImpl.open(tmp, 'w');
      try { await fh.writeFile(text); await fh.sync(); } finally { await fh.close(); }
      await fsImpl.rename(tmp, file);
    } catch (e) {
      try { await fsImpl.unlink(tmp); } catch { /* geçici dosya hiç oluşmamış olabilir */ }
      throw e;
    }
  }
  return {
    /** Salt okuma (anlık durum; değiştirmeyin) */
    read: () => state,
    /** Sıralı, bölünmez değişiklik: fn(kopya) döndürdüğü değer tx sonucu olur; hata ya da yazma hatasında durum aynı kalır. */
    tx(fn) {
      const run = async () => {
        const draft = revive(JSON.parse(json));
        const out = await fn(draft);
        const next = JSON.stringify(draft);
        if (next !== json) { await persist(next); state = draft; json = next; }
        return out;
      };
      const p = chain.then(run, run);
      chain = p.catch(() => {});
      return p;
    },
  };
}
