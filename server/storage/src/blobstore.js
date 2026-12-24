// Nesne deposu bağdaştırıcıları. Arayüz (hepsi Promise):
//   put(key, bytes) · get(key) → Uint8Array | null · del(key) · has(key) → bool
// Anahtar biçimi: [A-Za-z0-9/_-] (ör. "p/<proje>/<sürüm>"); depo yalnız şifreli veri görür.
//   createMemoryStore()                     testler
//   createFsStore(dir)                      geliştirme: yerel dosya sistemi (atomik yazma: geçici dosya + rename)
//   createS3Store({...})                    S3 uyumlu (AWS S3, MinIO, Cloudflare R2, Wasabi…), AWS SigV4; src/s3.js
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';

export const KEY_RE = /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/;
function checkKey(key) { if (typeof key !== 'string' || key.length > 512 || !KEY_RE.test(key)) throw new Error('geçersiz nesne anahtarı'); return key; }

export function createMemoryStore() {
  const m = new Map();
  return {
    kind: 'memory',
    async put(key, bytes) { m.set(checkKey(key), new Uint8Array(bytes)); },
    async get(key) { const v = m.get(checkKey(key)); return v ? new Uint8Array(v) : null; },
    async del(key) { m.delete(checkKey(key)); },
    async has(key) { return m.has(checkKey(key)); },
    size: () => m.size,
  };
}

export function createFsStore(dir) {
  const root = path.resolve(dir);
  const file = (key) => {
    const p = path.resolve(root, ...checkKey(key).split('/'));
    if (!p.startsWith(root + path.sep)) throw new Error('nesne anahtarı kök dışında');
    return p + '.bin';
  };
  return {
    kind: 'fs',
    root,
    async put(key, bytes) {
      const p = file(key);
      await fs.mkdir(path.dirname(p), { recursive: true });
      const tmp = `${p}.${randomBytes(6).toString('hex')}.tmp`;
      const fh = await fs.open(tmp, 'w');
      try { await fh.writeFile(bytes); await fh.sync(); } finally { await fh.close(); }
      await fs.rename(tmp, p);
    },
    async get(key) {
      try { return new Uint8Array(await fs.readFile(file(key))); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async del(key) { try { await fs.unlink(file(key)); } catch (e) { if (e.code !== 'ENOENT') throw e; } },
    async has(key) { try { await fs.access(file(key)); return true; } catch { return false; } },
  };
}
