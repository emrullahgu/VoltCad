# VoltCAD bulut proje deposu (server/storage)

Ü6.9 sunucusu: uçtan uca şifreli proje saklama, sürümleme, paylaşım bağlantıları, ekip klasörleri.
Kullanıcı belgesi: `docs/features/cloud.md`. Lisans: GPL-3.0-or-later. Bağımlılık yok (Node 20+).

Sunucu **yalnız şifreli veri** saklar: içerik zarfları, şifreli adlar, sarılmış anahtarlar, paylaşım yetki özetleri.

## Çalıştırma (yerel geliştirme)

```sh
cd server/storage
node bin/dev-token.mjs --sub gelistirici --plan pro      # yerel imza anahtarı + deneme belirteci yazdırır
STORAGE_TOKEN_KEYS='{"dev-…":"…"}' node bin/server.mjs   # 127.0.0.1:8787, veri ./data
npm test                                                  # node --test test/*.test.js (dış hizmet yok)
```

VoltCAD'de: `BULUTAYAR` → `http://127.0.0.1:8787`, `BULUTBELIRTEC` → yazdırılan belirteç, `BULUTDEPO`.

`dev-token.mjs` yalnız geliştirme içindir; gerçek belirteci hesap servisi (Ü6.1/Ü6.2) imzalar.

## Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `STORAGE_PORT`, `STORAGE_HOST` | 8787, 127.0.0.1 | Dinleme (üretimde TLS sonlandıran ters vekil arkasında) |
| `STORAGE_DATA_DIR` | `./data` | Üst veri `meta.json` ve `fs` nesne deposu |
| `STORAGE_BACKEND` | `fs` | `fs` ya da `s3` |
| `STORAGE_S3_ENDPOINT`, `_REGION`, `_BUCKET`, `_PREFIX` | | S3 uyumlu depo (yol biçimi adresleme) |
| `STORAGE_S3_ACCESS_KEY_ID`, `STORAGE_S3_SECRET_ACCESS_KEY`, `STORAGE_S3_SESSION_TOKEN` | | Gizli: yalnız ortamdan; günlüğe yazılmaz |
| `STORAGE_TOKEN_KEYS` | | JSON `{"kid": "<Ed25519 açık anahtar, base64url>"}`; anahtar döndürmede birden çok kid |
| `STORAGE_TOKEN_ISSUER` | (denetlenmez) | Beklenen `iss` |
| `STORAGE_TOKEN_AUDIENCE` | `voltcad-storage` | Beklenen `aud` |
| `STORAGE_CORS_ORIGINS` | | Virgülle ayrılmış web kökenleri |
| `STORAGE_HSTS`, `STORAGE_TRUST_PROXY` | 0 | `1`: HSTS başlığı; `X-Forwarded-For` ile hız sınırı |
| `STORAGE_MAX_BLOB_MB`, `STORAGE_MAX_VERSIONS`, `STORAGE_MAX_SHARE_DAYS` | 200, 50, 90 | Sınırlar |

## Yetki belirteci sözleşmesi (hesap servisi ile)

Kompakt JWS: `base64url(başlık).base64url(yük).base64url(imza)`.

- Başlık: `{"alg":"EdDSA","kid":"…"}`. `alg` sabittir; `none`, `HS256`, başlıkta `jwk`/`jku` yok sayılır ya da reddedilir.
- Yük: `sub` (kullanıcı), `plan` (`trial|standard|pro|team|edu|free`), `features[]` (`cloud` yazma yetkisi verir),
  `team: {id, role}` (Team planı), `dev` (cihaz özeti), `iat`, `nbf?`, `exp`, `iss`, `aud` (`voltcad-storage` içermeli).
- Eş anlamlılar: `feat` = `features`, `tid`/`trole` = `team`.
- Saat kayması toleransı 60 sn.

Hesap servisi başka bir biçim kullanırsa, `createFromConfig(cfg, {verifier})` ile kendi doğrulayıcısını verir:
`{ async verify(token) → normalizeClaims(yük) biçiminde kimlik }`.

Yazma (kaydetme, klasör, paylaşım) `trial|standard|pro|electrical|team|edu` planlarında ya da `cloud` özelliğinde açıktır.
Okuma, indirme ve silme her geçerli belirteçle yapılır (abonelik bitse de veri sahibinde kalır).

## API

Hepsi `Authorization: Bearer <belirteç>` ister (sağlık ve paylaşım açma hariç). Gövde JSON; sürüm yükleme çerçeve biçimi
(`'VCF1' | u32 BE JSON uzunluğu | JSON | şifreli zarf`).

| Yöntem ve yol | Görev |
|---|---|
| `GET /v1/health` | Sağlık |
| `GET /v1/bootstrap` | Kullanıcı, kota, anahtar demeti, klasörler (benim sarılı anahtarım), projeler, ekip üyelerinin açık anahtarları |
| `PUT /v1/keys[?replace=1]` | Anahtar demeti (parola değişiminde açık anahtar aynı kalmalı) |
| `POST /v1/folders` · `PATCH`/`DELETE /v1/folders/:id` | Klasör |
| `PUT`/`DELETE /v1/folders/:id/members/:uid` | Ekip klasörü üyeliği (aynı ekip, rol) |
| `PUT /v1/projects/:id` | Yeni sürüm (çerçeve; `baseRev`; proje yoksa `baseRev: 0` ile oluşturur). Eski temel → **409** `{head}` |
| `PATCH`/`DELETE /v1/projects/:id` | Şifreli adı değiştir / sil (mezar taşı kalır, kimlik yeniden kullanılmaz) |
| `GET /v1/projects/:id/versions` · `GET /v1/projects/:id/blob?rev=` | Sürüm listesi / şifreli zarf (`x-rev`, `x-sha256`) |
| `POST`/`GET /v1/projects/:id/shares` · `DELETE /v1/shares/:sid` | Paylaşım bağlantıları |
| `POST /v1/s/:sid/open` (`x-share-auth`) | Hesapsız açma → çerçeve `{projectId, rev, encMeta, wrappedDek}` + zarf |

Hata yanıtı: `{error, message}`; durumlar 400, 401, 402 (plan), 403, 404, 409 (çakışma), 410, 413, 429, 507 (kota).

## Üretim notları

- TLS sonlandırıcı (ters vekil) arkasında çalıştırın; `STORAGE_HSTS=1`, `STORAGE_TRUST_PROXY=1`.
- Tek süreçlidir (üst veri JSON dosyası, bellek içi hız sınırı). Çok örnek için `meta.js` arayüzüne (`read`, `tx`)
  veritabanı bağdaştırıcısı ve paylaşılan hız sınırlayıcı gerekir.
- S3 kovası herkese kapalı olmalı; nesneler zaten şifrelidir, sunucu tarafı şifreleme (SSE) ek katmandır.
