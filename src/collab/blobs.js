// İçerik adresli blob deposu — saf mantık, DOM yok, CRDT kütüphanesinden bağımsız.
//
// Büyük alan değerleri (uzun dizgiler: gömülü resim data: URL'leri; büyük diziler: katı model ağları, binlerce köşeli
// polyline …) kayıt alanının içine değil, ayrı bir "blobs" koleksiyonuna konur. Alanda yalnız bir başvuru kalır:
//   { "$vcblob": "sha256-<64 hex>", "n": <bayt> }
// Anahtar, değerin kanonik JSON'unun (RFC 8259, anahtarlar sıralı) UTF-8 baytlarının SHA-256 özetidir (FIPS 180-4).
// Sonuç:
//   - Aynı içerik bir kez taşınır (kopyalanan blok/resim yeniden gönderilmez).
//   - Blob değişmezdir: aynı anahtar her eşte aynı içeriktir; eşzamanlı yazma çakışması olmaz.
//   - Okurken özet yeniden hesaplanır; tutmayan (bozuk ya da kötü niyetli) blob reddedilir.
// Çöp toplama (başvurusuz blobları silme) yalnız tek kullanıcılı sıkıştırmada güvenlidir: eşzamanlı bir eş aynı blobu
// yeniden başvurabilir. Bu yüzden model kendiliğinden silmez; unreferencedBlobs() yalnız listeler.
import { sha256Hex, canonicalJson, utf8, decodeUtf8 } from '../plugin-host.js';
import { t } from '../i18n.js';

export const BLOB_REF = '$vcblob';
/** Bu boyuttan (bayt, kanonik JSON) büyük alan değerleri bloba taşınır */
export const BLOB_MIN = 64 * 1024;
const KEY_RE = /^sha256-[0-9a-f]{64}$/;

export const validBlobKey = (k) => typeof k === 'string' && KEY_RE.test(k);
export const isBlobRef = (v) => v != null && typeof v === 'object' && !Array.isArray(v) && validBlobKey(v[BLOB_REF]);

/** Değeri blob baytlarına çevirir: {key, bytes} */
export function encodeBlob(value) {
  const bytes = utf8(canonicalJson(value));
  return { key: 'sha256-' + sha256Hex(bytes), bytes };
}

/** Blob baytlarını doğrulayıp değere çevirir. Özet tutmazsa Error. */
export function decodeBlob(key, bytes) {
  if (!validBlobKey(key) || !(bytes instanceof Uint8Array)) throw new Error(t('Ortak çalışma: geçersiz blob'));
  if ('sha256-' + sha256Hex(bytes) !== key) throw new Error(t('Ortak çalışma: blob özeti tutmuyor ({key})', { key: key.slice(0, 19) }));
  return JSON.parse(decodeUtf8(bytes));
}

// Ucuz ön eleme: yalnız uzun dizgi ve çok öğeli dizi/nesneler ölçülür (her alanı JSON'a çevirmek 100 bin nesnede pahalı)
function bigEnough(v, min) {
  if (typeof v === 'string') return v.length * 3 >= min && utf8(v).length + 2 >= min;
  if (v == null || typeof v !== 'object') return false;
  const n = Array.isArray(v) ? v.length : Object.keys(v).length;
  if (n * 4 < min / 64) return false; // öğe başına en az ~16 bayt varsayımıyla ölçmeye değmez
  return JSON.stringify(v).length >= min;
}

/**
 * Alan grubu değerinin (nesne) büyük özelliklerini blob başvurusuna çevirir. put(key, bytes) yeni blobu depolar.
 * Değer nesne değilse ya da hiçbir özellik büyük değilse aynı değer döner (kopyalanmaz).
 */
export function blobify(group, put, { min = BLOB_MIN } = {}) {
  if (group == null || typeof group !== 'object' || Array.isArray(group)) return group;
  let out = null;
  for (const [k, v] of Object.entries(group)) {
    if (!bigEnough(v, min)) continue;
    const { key, bytes } = encodeBlob(v);
    put(key, bytes);
    (out ||= { ...group })[k] = { [BLOB_REF]: key, n: bytes.length };
  }
  return out || group;
}

/**
 * blobify'ın tersi. get(key) → Uint8Array | undefined. Eksik ya da bozuk blob: özellik çıkarılır ve missing'e yazılır
 * (veri yok sayılmaz, rapor edilir). Değişiklik yoksa aynı değer döner.
 */
export function unblobify(group, get, missing = null) {
  if (group == null || typeof group !== 'object' || Array.isArray(group)) return group;
  let out = null;
  for (const [k, v] of Object.entries(group)) {
    if (!isBlobRef(v)) continue;
    out ||= { ...group };
    const bytes = get(v[BLOB_REF]);
    try {
      if (!bytes) throw new Error('missing');
      out[k] = decodeBlob(v[BLOB_REF], bytes);
    } catch {
      delete out[k];
      if (missing) missing.add(v[BLOB_REF]);
    }
  }
  return out || group;
}

/** Değer ağacında geçen blob anahtarları (kayıt alanlarının ilk düzeyi) */
export function blobRefsOf(group, into = new Set()) {
  if (group == null || typeof group !== 'object' || Array.isArray(group)) return into;
  for (const v of Object.values(group)) if (isBlobRef(v)) into.add(v[BLOB_REF]);
  return into;
}
