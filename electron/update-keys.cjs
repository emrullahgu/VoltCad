// Ü7 imzalı güncelleme kanalı: güvenilir açık anahtarlar ve besleme adresi. Ayrıntı: docs/features/guncelleme.md
//
// ANAHTAR LİSTESİ BOŞ GELİR. Resmî imzalı sürüm hazırlanırken:
//   1. node tools/release-sign.mjs keygen --out <güvenli-yol>/voltcad-release.key
//      (gizli anahtar yalnız o dosyaya yazılır; ekrana basılmaz; depoya EKLENMEZ — CI'da gizli değişken olarak saklanır)
//   2. Komutun yazdığı {kid, publicKey} satırını aşağıdaki KEYS listesine ekleyin ve FEED adresini gerçek sunucuyla değiştirin.
//   3. Anahtar değiştirilirken eski anahtar notAfter ile bir süre listede kalır (geçiş dönemi).
// Liste boşken güncelleme denetimi "anahtar yapılandırılmamış" der ve hiçbir bildirimi kabul etmez (kapalı başarısız).
//
// Gizli anahtar, sertifika ya da parola bu dosyaya YAZILMAZ: burada yalnız açık anahtarlar bulunur.
'use strict';

/** @type {{kid: string, publicKey: string, notAfter?: string}[]} publicKey: ham 32 bayt Ed25519 açık anahtarı, base64 */
const KEYS = Object.freeze([]);

/**
 * Güncelleme beslemesi (kanal dosyaları: <FEED>/stable.json, <FEED>/beta.json). ".invalid" alan adı (RFC 2606)
 * çözümlenmez: gerçek adres resmî sürüm yapılandırmasında verilir.
 */
const FEED = 'https://updates.voltcad.invalid/desktop';

module.exports = { KEYS, FEED };
