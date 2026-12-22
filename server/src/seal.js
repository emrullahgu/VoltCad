// Durağan hâlde şifreleme (AES-256-GCM): geri okunması gereken gizli değerler (TOTP sırrı) depoya şifreli yazılır.
// Anahtar yalnız ortamdan (VOLTCAD_DATA_KEY, base64url 32 bayt) gelir; veri dosyasıyla aynı yerde tutulmamalıdır.
import crypto from 'node:crypto';
import { b64u, fromB64u } from './util.js';

export function createSealer(key) {
  const k = Buffer.isBuffer(key) ? key : fromB64u(key);
  if (k.length !== 32) throw new Error('VOLTCAD_DATA_KEY 32 bayt (base64url) olmalı');
  const macKey = crypto.createHmac('sha256', k).update('voltcad-mac-v1').digest(); // şifreleme anahtarından ayrı alt anahtar
  return {
    /** Anahtarlı özet (HMAC-SHA-256): depo tek başına ele geçse de değer (ör. e-posta) sözlükle bulunamaz */
    mac: (purpose, text) => crypto.createHmac('sha256', macKey).update(`${purpose}:${text}`).digest('hex'),
    /** aad: kaydın sahibi (kullanıcı kimliği) — şifreli değer başka kayda taşınamaz */
    seal(text, aad = '') {
      const iv = crypto.randomBytes(12);
      const c = crypto.createCipheriv('aes-256-gcm', k, iv);
      c.setAAD(Buffer.from(String(aad)));
      const ct = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
      return `v1.${b64u(iv)}.${b64u(ct)}.${b64u(c.getAuthTag())}`;
    },
    open(sealed, aad = '') {
      const [v, iv, ct, tag] = String(sealed || '').split('.');
      if (v !== 'v1' || !tag) throw new Error('Şifreli değer biçimi geçersiz');
      const d = crypto.createDecipheriv('aes-256-gcm', k, fromB64u(iv), { authTagLength: 16 });
      d.setAAD(Buffer.from(String(aad)));
      d.setAuthTag(fromB64u(tag));
      return Buffer.concat([d.update(fromB64u(ct)), d.final()]).toString('utf8');
    },
  };
}
