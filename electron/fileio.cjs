// Dosya okuma ve hata açıklaması: kilitli, salt okunur, bulunamayan, ağda erişilemeyen dosya ve dolu disk için
// kullanıcıya işletim sistemi kodu yerine ne olduğunu ve ne yapabileceğini söyleyen ileti (Türkçe kaynak metin).
'use strict';
const path = require('node:path');
const { t } = require('./i18n.cjs'); // çıkarıcı işareti: from 'i18n'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NETWORK = new Set(['ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'EHOSTDOWN', 'ECONNRESET', 'ENOTCONN', 'ENETDOWN', 'ENODEV', 'ENXIO', 'EPIPE']);

/** Hata → ileti (dosya adı içermez; çağıran ekler). write: yazma sırasında mı */
function explain(err, { write = false } = {}) {
  const code = String(err?.code || '');
  if (code === 'ENOENT' || code === 'ENOTDIR') return write ? t('Klasör bulunamadı; taşınmış, silinmiş ya da ağ bağlantısı kopmuş olabilir.') : t('Dosya bulunamadı; taşınmış, silinmiş ya da ağ bağlantısı kopmuş olabilir.');
  if (code === 'EBUSY' || code === 'ETXTBSY') return t('Dosya başka bir program tarafından kullanılıyor. O programda kapatıp yeniden deneyin.');
  if (code === 'READONLY') return t('Dosya salt okunur. Başka bir adla kaydedin.');
  if (code === 'EROFS') return t('Sürücü salt okunur (yazmaya kapalı).');
  if (code === 'EACCES' || code === 'EPERM') return write ? t('Dosyaya yazılamıyor: başka bir programda açık olabilir ya da bu klasöre yazma izniniz yok.') : t('Dosyayı okuma izniniz yok ya da dosya başka bir programda açık.');
  if (code === 'ENOSPC' || code === 'EDQUOT') return t('Diskte yeterli yer yok. Yer açıp yeniden kaydedin ya da başka bir sürücü seçin.');
  if (code === 'EISDIR') return t('Bu bir klasör, dosya değil.');
  if (code === 'ENAMETOOLONG') return t('Dosya yolu çok uzun.');
  if (code === 'ERR_FS_FILE_TOO_LARGE') return t('Dosya çok büyük (2 GB üzeri).');
  if (code === 'EMFILE' || code === 'ENFILE') return t('Çok sayıda dosya açık; birkaçını kapatıp yeniden deneyin.');
  if (NETWORK.has(code)) return t('Ağ sürücüsüne ulaşılamıyor. Bağlantıyı denetleyip yeniden deneyin.');
  if (code === 'UNKNOWN' || code === 'EIO') return t('Dosya okunamadı ya da yazılamadı. Ağ, disk ya da bulut eşitlemesi (yalnız çevrimiçi dosya) hata verdi.');
  return String(err?.message || err || t('hata'));
}
/** Aynı kodla, anlaşılır iletili hata */
function friendly(err, opts) { const e = new Error(explain(err, opts) + (err?.kept ? ' ' + t('Önceki sürüm şu dosyada duruyor: {path}', { path: err.kept }) : '')); e.code = err?.code; e.cause = err; return e; }

/** Dosyayı eşzamansız okur (yavaş ağda pencere donmaz). Kısa süreli kilitte (virüs tarayıcı, eşitleme) birkaç kez dener. */
async function readFileFor(p, { fsp = require('node:fs').promises, tries = 3, pause = 200 } = {}) {
  for (let i = 1; ; i++) {
    try {
      const buf = await fsp.readFile(p);
      return { name: path.basename(p), path: p, data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
    } catch (e) {
      if (i >= tries || (e?.code !== 'EBUSY' && e?.code !== 'EPERM')) throw friendly(e);
      await sleep(pause * i);
    }
  }
}

/** Var olan hedef yazılabilir mi (Windows: salt okunur özniteliği; POSIX: izinler). Yok ya da denetlenemiyorsa true. */
function writable(fsx, p) {
  try { fsx.accessSync(p, fsx.constants.W_OK); return true; } catch (e) { return !(e && ['EPERM', 'EACCES', 'EROFS'].includes(e.code)); }
}

module.exports = { explain, friendly, readFileFor, writable };
